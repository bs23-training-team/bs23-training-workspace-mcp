# API module: `assessment`

The API runs the deadline sweep itself: every 10 minutes (`ASSESSMENT_SWEEP_CRON`, see
`apps/api/README.md`, "Background jobs") it submits the attempts whose time is over
as `TIME_UP`. `SCHEDULED_JOBS=off` turns it off. The submit endpoint still finalizes
an expired attempt as `TIME_UP` when it is called.

The `ExpertiseVersion.intake` JSON is the source of truth for About you answers.
Skill analysis should read it. The scalar fields `experience`, `joiningRole`,
`confidence`, `goals`, and `improvements` are retained for compatibility and
may contain derived values or empty defaults.

The Skill Assessment question set is written by a Claude agent through the MCP
task queue (kind `QUESTION_SET`), not by OpenRouter. Saving the PM configuration
queues one task; the trainee's `POST intakes/:id/question-set` answers `PREPARING`
or `READY`. It allows five requests per minute per authenticated user and
workspace on each API instance.

**Owner:** E03 · **Requirements:** SRS INIT-01–06, AI-01–05, EXAM-01–04 · PRD US07–US12, US18

Expertise survey, initial test and retest, AI evaluation adapter, results, catalog-only recommendations (the old course exam engine and its quiz tables were removed, E11).

## Suggested layout

```
assessment/
├── assessment.module.ts          # AssessmentModule: already registered in src/app.module.ts
├── assessment.controller.ts      # HTTP routes (thin: validate input, call the service)
├── assessment.service.ts         # business rules (uses PrismaService)
├── dto/                      # request/response classes; shared shapes go to packages/contracts
└── assessment.service.spec.ts    # tests (Vitest)
```

## Rules

- Business rules live here, not in `apps/web` (SRS: NestJS owns authority).
- Check role, workspace and record access on every route.
- Talk to another module only through its exported service, never by writing
  to its tables.
- Imports between our own files end in `.js` (ESM): `import { AssessmentService } from './assessment.service.js';`
- Database models for this module: your section in `apps/api/prisma/schema/` (see its README).

## Results after hand-in (F3, F4, F5)

Every path that sets a version to `SUBMITTED` (trainee submit, the time-up job and CLI) goes through
`ExpertiseSubmissionService.finalizeLocked`, which calls `ExpertiseResultsPipeline.afterSubmit` in the same transaction.

- **F3 grading.** With no non-skipped written answer the server grades at once (MCQ marks, skipped = 0). Otherwise it queues one
  `ASSESSMENT_GRADING` task; the agent saves the written grades and the server does the rest in the same transaction.
- **F4 skill analysis** is a server rule (`expertise-skill-rule.ts`), no AI. STRONG at 90% or more gets "apply", other STRONG "maintain".
- **F5 course suggestions.** Weak skills queue one `COURSE_SUGGESTIONS` task; none to suggest is final at once. A suggestion is matched to an existing course of the same workspace when the title and a target skill are the same (`matchCatalogCourse`): any course of the workspace can match, there is no approval step (the `Course.isApproved` filter, which nothing could ever satisfy, was removed, E11).
- `POST intakes/:id/grade`, `/skill-analysis` and `/recommendations` run no AI: they answer `READY` (with `data`), `PREPARING` or
  `WAITING_FOR_PM`, and queue a task only when none is open and the latest did not fail.

## PM tracker (`GET /assessment/overview`)

PM only, filtered by the PM's workspace. One row per active trainee with the latest `ExpertiseVersion`. The stage comes from one pure function, `deriveAssessmentStage` in `assessment-stage.ts`. The real order is: About you (`PENDING_CONFIGURATION`), the PM sets time and marks (`READY_TO_START`, question task queued), the agent saves the questions (`questionsGeneratedAt`), start (`IN_PROGRESS`), hand-in (`SUBMITTED`), grading (`marksObtained`), course suggestions (`recommendationsGeneratedAt`). Three queries however many trainees; at most 500 trainees are read (`capped`); query: `page`, `pageSize` (max 100), `stage`, `search`.

A row that waits on an AI task (questions, grading, course suggestions) also has `taskState`: `PREPARING` (task open) or `WAITING_FOR_PM` (the newest task FAILED or was cancelled).

### Keep going, and why a list can be empty

- Saving an `ASSESSMENT_GRADING` result answers with `nextTasks: [{ kind: 'COURSE_SUGGESTIONS', targetId }]` when the save queued the suggestions task, and without `nextTasks` otherwise. Existing fields are unchanged. The tool descriptions and the grading instructions tell the agent to call `list_ai_tasks` again until no task is queued.
- The recommendations answers carry `suggestionsReason` (`suggestionsReason()` in `expertise-course-proposals.ts`, built on `proposalEvidence`, so the 80 percent rule exists once): `NONE_NEEDED_ALL_SKILLS_AT_OR_ABOVE_80`, `NO_TOPIC_ON_QUESTIONS`, `WAITING_FOR_AGENT`, `WAITING_FOR_PM`, `READY`.

### Integrity column

`integrity` is `null` without an attempt, else `{ level: 'CLEAR' | 'REVIEW' | 'HIGH', counts: { AWAY, QUESTION_COPY, ANSWER_PASTE } }`. `deriveIntegrity` (`assessment-integrity.ts`) decides the level and keeps its thresholds in `HIGH_ANSWER_PASTE_AT` and `HIGH_AWAY_AT`: CLEAR with no events, HIGH from one paste into an answer or five AWAY events, REVIEW otherwise. The counts come from one `groupBy` on `ProctoringViolation` for the fetched attempts. `?integrity=REVIEW|HIGH` keeps that level or higher (400 for anything else). It is a signal for the PM to look closer, not proof: the browser cannot see another device.
