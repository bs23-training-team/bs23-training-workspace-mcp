# Skill Assessment, part 1: About you, PM settings and the question set

**User story:** As a trainee, I want to tell my PM about my background and then get a set of questions that fits me, so that the first Skill Assessment measures what I actually work with. As a PM, I want to set the time and marks and let my Claude agent write the questions, so that I do not write them myself.

The Skill Assessment is gated: a trainee whose first assessment (version 1) is not yet submitted is redirected by the shell to `/trainee/onboarding` (`app-shell.tsx`, `gated`).

```mermaid
sequenceDiagram
    actor T as Trainee
    participant W as Web /trainee/onboarding (OnboardingPage, IntakeForm)
    participant A as API /assessment
    participant S as AssessmentService
    participant D as DB (ExpertiseVersion, Notification, AiTask)
    actor PM
    participant PW as Web /pm/assessment/intakes/:id (PmAssessment)
    participant Q as AI task QUESTION_SET
    actor AG as Claude agent (MCP)

    T->>W: Pick skills
    W->>A: POST /assessment/intake/questions (selectedSkills)
    Note over A: Roles USER. Limit 5 per minute per trainee.
    alt Resource of the trainee is not allowed
        A-->>W: 403 "This account cannot access assessment intake."
    else Too many requests
        A-->>W: 429 "Too many intake question requests. Try again in a minute."
    else OK
        A-->>W: Fixed question list per skill (no AI)
    end

    T->>W: Answer and submit About you
    W->>A: POST /assessment/intake
    A->>S: submitIntake
    alt A different initial intake already exists
        S-->>W: 409 "An initial assessment already exists for this account."
    else OK
        S->>D: ExpertiseVersion version 1, status PENDING_CONFIGURATION
        S->>D: Notification to every PM "About you submitted" (link to the intake page)
        S-->>W: 200
        W-->>T: Waiting for the PM (step 1)
    end

    PM->>PW: Open the intake from the bell or the tracker
    PW->>A: GET /assessment/intakes/:id (Roles PM)
    PM->>PW: Set time (minutes) and total marks
    PW->>A: PATCH /assessment/intakes/:id/configuration
    alt Values missing or out of range
        A-->>PW: 400 "Provide durationMin and totalMarks." or the range message
    else Not waiting for configuration (already set)
        A-->>PW: 409 "Assessment is not awaiting configuration."
    else Not found
        A-->>PW: 404 "Assessment intake not found."
    else OK
        S->>D: status READY_TO_START, durationMin, totalMarks
        S->>Q: enqueue QUESTION_SET (target = ExpertiseVersion id), CREATED event
    end

    loop Every 30 seconds while the tab is visible
        W->>A: POST /assessment/intakes/:id/question-set
        alt Questions saved
            A-->>W: READY
        else Task QUEUED or CLAIMED
            A-->>W: PREPARING
        else Latest task FAILED or CANCELLED
            A-->>W: WAITING_FOR_PM
        else More than the request limit
            A-->>W: 429 "Too many question-set requests. Try again in a minute."
        end
    end

    AG->>Q: list_ai_tasks, claim_ai_task (see 21)
    AG->>Q: get_task_context (batch 1), then save_task_result (batch 1)
    Note over Q: A set of more than 10 questions is written in batches of 10. Each batch is validated alone and against the other staged batches, then kept in AiQuestionBatch. Nothing is visible to the trainee yet.
    AG->>Q: get_task_context and save_task_result for each other batch
    Q->>D: Last batch: rebuild the plan, check count, marks and minutes of the whole set, write Question, QuestionOption, ExpertiseQuestion, set questionsGeneratedAt, delete the staged batches
    W->>A: next check returns READY
    W-->>T: "Start" button
```

Error branches of the agent side (all in `ai-task.service.ts`, `expertise-question-set.handler.ts`):

- A batch that is not valid: tool error `validation_failed` with the reason. The task stays CLAIMED, attempts +1. The third rejected save in a row sets the task FAILED and every PM gets the bell notice "AI task failed".
- `batch_required` (several batches but no batch number), `invalid_batch`, `batches_missing` (final save with a batch not staged).
- The target no longer fits (`target_not_ready`) fails the task at once.
- A FAILED or CANCELLED task makes the trainee page show "waiting for the PM"; the PM retries it on `/pm/ai-tasks` (see [22](22-pm-ai-tasks-page.md)).
- A task nobody claims for 10 minutes is shown as "Your Claude agent is not running" (see [21](21-agent-loop-lease-and-silent-task.md)).

## Source

- Web: `apps/web/src/features/assessment/pages/OnboardingPage.tsx`, `components/intake-form.tsx`, `pages/PmAssessment.tsx`, `api.ts`; `apps/web/src/features/shell/components/app-shell.tsx`
- API routes (`apps/api/src/modules/assessment/assessment.controller.ts`): `POST /assessment/intake/questions`, `POST /assessment/intake`, `GET /assessment/intakes/:id`, `PATCH /assessment/intakes/:id/configuration`, `POST /assessment/intakes/:id/question-set`
- Services: `assessment.service.ts` (`intakeQuestions`, `submitIntake`, `configureIntake`), `intake-questions.service.ts`, `expertise-questions.service.ts` (`generate`)
- AI task: kind `QUESTION_SET`, `expertise-question-set.handler.ts`, `expertise-question-batches.ts` (`BATCH_SIZE` 10)
- DB: `ExpertiseVersion`, `AiTask`, `AiTaskEvent`, `AiQuestionBatch`, `Question`, `QuestionOption`, `ExpertiseQuestion`, `Notification`
