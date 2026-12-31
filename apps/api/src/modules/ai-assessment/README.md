# API module: `ai-assessment`

**Web:** [apps/web/src/features/ai-assessment](../../../../web/src/features/ai-assessment)

The **Progress Check**. The AI suggests questions on what a user did in the last week or month (sprint tasks
and assigned courses). The PM keeps the ones they want and **assigns** them. The user takes the assessment with a
timer and proctoring, and **submits**. The AI writes a report, and the PM reads it.

## Routes

No global prefix. Every route needs a signed-in user. The PM routes return `403` to a user, and the `/me` routes
return `403` to a PM.

| Route | Who | What |
| --- | --- | --- |
| `POST /pm/ai-assessment/questions` | PM | Reads the work of a user the PM manages and asks the AI for questions. **Nothing is saved.** |
| `POST /pm/ai-assessment/assessments` | PM | Assigns the reviewed questions to the user. The user gets a bell notice. |
| `GET /pm/ai-assessment/assessments` | PM | The assessments of the PM's users. |
| `GET /pm/ai-assessment/assessments/:id` | PM | The report and what the user did while taking it (left the page, copied a question, pasted). |
| `POST /pm/ai-assessment/assessments/:id/report` | PM | Writes the report again when the AI could not grade at hand-in. |
| `POST /pm/ai-assessment/assessments/:id/close` | PM | Hands in an overdue assessment the user never submitted, and writes the report. |
| `DELETE /pm/ai-assessment/assessments/:id` | PM | Takes back an assessment that was not started yet (`409` otherwise). It is deleted. |
| `GET /me/final-assessments` | user | Their own assessments. |
| `GET /me/final-assessments/:id` | user | One assessment. The right options and expected points are never sent. |
| `POST /me/final-assessments/:id/start` | user | Starts the clock (`startedAt`). |
| `PUT /me/final-assessments/:id/answers` | user | Saves the answers (the page does this about every 8 seconds). |
| `POST /me/final-assessments/:id/events` | user | Records a proctoring event: `AWAY`, `QUESTION_COPY` or `ANSWER_PASTE`. |
| `POST /me/final-assessments/:id/submit` | user | Hands in and writes the report. |

## Rules

- Identity comes only from `req.user`. A user reads only their own assessments. Every PM works with every user of
  their own workspace (`User.pmId` only records who created the user). Every query filters on the workspace.
- The time starts at **Start**, not at assignment. After the deadline nothing more is accepted. The first write
  after the deadline (save, event or submit) hands the answers in. A `GET` never changes anything.
- If the AI cannot grade, the answers stay saved and the PM asks again (`/report`).
- The number of questions follows the amount of work found: weekly 3 to 8, monthly 6 to 15 (base 3 weekly or 6 monthly, plus one per 3 work items), at 5 minutes per question (the AI may change the time). A request may carry at most 20 questions. A score of 70
  or more is `READY_FOR_INDUSTRY`, otherwise `NEED_IMPROVEMENT`.
- Proctoring events are capped at 200 per assessment.
- When a PM confirms the grades of a **course final** (`POST /pm/ai-assessment/assessments/:id/confirm`) and the verdict is `READY_FOR_INDUSTRY` (70 points or more), `FinalAssessmentService.confirm` reports it to growth-core's exported `RewardService`, which adds the course-final XP at once, once per learner and final assessment. A lower verdict gives no XP. A failure to add the XP is logged and the confirm stands. The Progress Check above gives no XP.

## Environment

No variable is needed. The question drafts (`PROGRESS_QUESTIONS`) and the reports (`PROGRESS_REPORT`) are written by a Claude agent
through the MCP task queue, not by OpenRouter.

## Known limits

- Two rate limits, **per API instance and in memory** (they reset on restart and are not shared between
  instances): 5 question-set requests per PM per minute (`429`), and 900 proctoring events per user per minute.
  The page ignores a refused event.
- One tab switch sends two `AWAY` events (`visibilitychange` and `blur` both fire).
- The AI call has a 60 second timeout. Questions are not saved until the PM assigns them.

## Layout

```
ai-assessment/
├── ai-assessment.module.ts                # wiring (imports identity and notifications)
├── ai-assessment.controller.ts            # HTTP only: the PM controller and the user controller
├── ai-assessment.service.ts               # asks the AI for questions and writes the report
├── ai-assessment-evidence.service.ts      # reads the user's sprint tasks and courses
├── final-assessment.service.ts            # the life of one assessment: assign, start, save, events, submit, close
├── ai-assessment.validation.ts            # request checks
├── ai-assessment.prompts.ts               # the AI prompts
└── ai-use-signals.ts                      # measured signals of AI use in the answers
```

The unit tests are in `apps/api/test/unit/modules/ai-assessment/` and the report fixture in `apps/api/test/support/modules/ai-assessment/`.

Shared types: `packages/contracts/src/ai-assessment`. Tables: `FinalAssessment`, `FinalAssessmentEvent`.
