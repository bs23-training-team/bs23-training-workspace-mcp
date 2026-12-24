# Progress Check: AI questions, taking it, and the AI report

**User story:** As a PM, I want to give a trainee a weekly or monthly Progress Check made from their real work, and get a written report, so that I can see how they are doing without writing questions or marking answers by hand. As a trainee, I want a clear timed test and a fair record of what I did.

## PM asks for questions and assigns them

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/final-assessment (FinalAssessmentPage)
    participant A as API /pm/ai-assessment
    participant S as AiAssessmentService and FinalAssessmentService
    participant D as DB (AiQuestionDraft, AiTask, FinalAssessment, Notification)
    actor AG as Claude agent (MCP)

    PM->>W: Pick a trainee, period (weekly or monthly), depth, question types
    W->>A: POST /pm/ai-assessment/questions
    Note over A: Guards JwtAuthGuard, RolesGuard PM. Limit 5 per minute per PM.
    alt Body not valid
        A-->>W: 400 with the reason
    else Trainee not found in the workspace
        A-->>W: 404 "User not found."
    else Too many requests
        A-->>W: 429 "Too many question-set requests. Try again in a minute."
    else OK
        S->>D: Read the work of the period (sprint tasks and courses), count questions (weekly 3 to 8, monthly 6 to 15)
        S->>D: Transaction: AiQuestionDraft WRITING and AiTask PROGRESS_QUESTIONS (CREATED event)
        A-->>W: 200 draftId, WRITING
    end

    loop Every 15 seconds
        W->>A: GET /pm/ai-assessment/drafts/:id
        A-->>W: WRITING, or WAITING_FOR_PM when the latest task FAILED or was cancelled, or READY with the questions
    end

    AG->>D: list_ai_tasks, claim_ai_task, get_task_context (see 21)
    AG->>D: save_task_result with the questions
    alt Questions not valid (count, types, topics)
        D-->>AG: tool error validation_failed. Task stays CLAIMED, attempts +1, FAILED on the 3rd
    else Valid and draft still WRITING
        D->>D: Draft becomes READY with the questions. Notice to the PM who asked.
    end

    PM->>W: Review the questions, set the minutes (5 to 240), Assign
    W->>A: POST /pm/ai-assessment/assessments (draftId and the kept questions)
    alt Trainee archived
        A-->>W: 404 "User not found."
    else Trainee already has a Progress Check that is not finished
        A-->>W: 409 "This user already has a Progress Check that is not finished."
    else Draft not READY or already used
        A-->>W: 409 "This question draft is not ready or was already used."
    else Questions are not the draft's questions in its order
        A-->>W: 400 "The questions must be questions of the draft, in its order, with at least one kept."
    else OK
        S->>D: Transaction: draft USED, FinalAssessment ASSIGNED, notice to the trainee (link /trainee/final-assessment)
        A-->>W: The assessment
    end
```

## The trainee takes it

```mermaid
sequenceDiagram
    actor T as Trainee
    participant W as Web /trainee/final-assessment (MyFinalAssessmentPage)
    participant A as API /me/final-assessments
    participant S as FinalAssessmentService
    participant D as DB

    T->>W: Open the list
    W->>A: GET /me/final-assessments
    T->>W: Start (or Continue)
    W->>A: POST /:id/start
    alt Already handed in
        A-->>W: 409 "This assessment is already handed in."
    else Not the trainee's, or another workspace
        A-->>W: 404 "Assessment not found."
    else OK
        S->>D: status IN_PROGRESS, startedAt = now
    end
    loop Every 8 seconds and before handing in
        W->>A: PUT /:id/answers (all answers)
    end
    par Integrity events
        W->>A: POST /:id/events (AWAY, copy, paste)
        A-->>W: 204, or 429 "Too many events. Try again in a minute."
    end
    alt Trainee hands in
        W->>A: POST /:id/submit
        A-->>W: 409 "Press Start first." if it was not started
    else The time is over (the page timer, or any write after the deadline)
        W->>A: POST /:id/submit
    end
    S->>D: Transaction: status SUBMITTED (only the first caller wins), submitReason MANUAL or TIME_UP
    alt No written question
        S->>D: Build the report on the server, store it
    else Written questions
        S->>D: Enqueue AiTask PROGRESS_REPORT
    end
    S->>D: Notice to every PM "Progress Check handed in"
```

## The report and what the PM can do

```mermaid
flowchart TD
    Q["AI task PROGRESS_REPORT queued"] --> C["Agent: get_task_context: the questions with the saved answers (no name, e-mail or id)"]
    C --> S["Agent: save_task_result with a mark for every written answer"]
    S --> V{"Valid, and report still empty?"}
    V -- "validation_failed" --> RJ["Rejected: attempts +1. 3 in a row: FAILED, bell notice to every PM"]
    V -- "target_not_ready" --> FL["FAILED at once"]
    V -- Yes --> K{"Weekly or monthly, or a course final?"}
    K -- "Weekly or monthly" --> FIN["Report saved and final. Notice to every PM: Progress Check report ready"]
    K -- "Course final" --> DR["Report saved as a draft (agentReport kept). Notice to every PM: ready for review. See 13 for the PM confirmation."]
    PMA["PM on /pm/final-assessment"] --> X1["Take it back: DELETE /pm/ai-assessment/assessments/:id (only while ASSIGNED, else 409)"]
    PMA --> X2["Close it and write the report: POST /:id/close (only IN_PROGRESS and after the deadline, else 409 It is not in progress or The time is not over yet)"]
    PMA --> X3["Write the report again: POST /:id/report (only SUBMITTED, else 409 It is not handed in yet)"]
```

A weekly or monthly Progress Check has no PM confirmation step in the code: `POST /pm/ai-assessment/assessments/:id/confirm` answers 409 "Only the final assessment of a course is confirmed by a PM." for it. The confirmation belongs to the course final assessment, in [13](13-course-final-assessment.md).

## Source

- Web: `apps/web/src/features/ai-assessment/pages/FinalAssessmentPage.tsx`, `MyFinalAssessmentPage.tsx`, `draft-state.ts` (`DRAFT_POLL_MS` 15000), `api.ts`
- API routes (`ai-assessment.controller.ts`): `POST /pm/ai-assessment/questions`, `GET /pm/ai-assessment/drafts/:id`, `POST` and `GET /pm/ai-assessment/assessments`, `GET /assessments/:id`, `POST /assessments/:id/report`, `POST /assessments/:id/close`, `DELETE /assessments/:id`; `GET /me/final-assessments`, `GET /:id`, `POST /:id/start`, `PUT /:id/answers`, `POST /:id/events`, `POST /:id/submit`
- Services: `ai-assessment.service.ts`, `final-assessment.service.ts`, `ai-assessment-evidence.service.ts`
- AI tasks: `PROGRESS_QUESTIONS` (`progress-questions.handler.ts`), `PROGRESS_REPORT` (`progress-report.handler.ts`)
- DB: `AiQuestionDraft`, `FinalAssessment`, `FinalAssessmentEvent`, `AiTask`, `AiTaskEvent`, `Notification`
