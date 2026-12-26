# Skill Assessment, part 3: grading, course suggestions, results and the PM tracker

**User story:** As a trainee, I want to see my marks, my strong and weak skills and the courses suggested for me after I hand in, so that I know what to learn next. As a PM, I want a tracker that shows where every trainee is and what is stuck, so that I can step in.

## From hand-in to suggestions

```mermaid
flowchart TD
    H[Submit or time up: version becomes SUBMITTED] --> P{"Any written answer to mark?"}
    P -- No --> G0["Server grades at once: multiple choice marks, skipped = 0 (ExpertiseResultsPipeline.gradeAtOnce)"]
    P -- Yes --> T1["Enqueue AI task ASSESSMENT_GRADING in the same transaction"]
    T1 --> AG1["Agent: get_task_context returns the written answers and rubrics (positions only, no name)"]
    AG1 --> S1["Agent: save_task_result with a grade for every position and criterion"]
    S1 --> V1{"Valid and target still waiting?"}
    V1 -- "No: validation_failed" --> R1["Task stays CLAIMED, attempts +1. 3 rejected saves in a row: FAILED and a bell notice to every PM"]
    V1 -- "No: target_not_ready" --> F1["Task FAILED at once"]
    V1 -- Yes --> G1["Server writes marks and totals, skill results"]
    G0 --> A["Rule analysis by the server (strengths and practice list), no AI task"]
    G1 --> A
    A --> E{"Skills with evidence for course suggestions?"}
    E -- No --> Z["recommendationsGeneratedAt set: nothing to suggest, final"]
    E -- Yes --> T2["Enqueue AI task COURSE_SUGGESTIONS"]
    T2 --> AG2["Agent: get_task_context returns weak skills and preferred roles"]
    AG2 --> S2["Agent: save_task_result with course proposals"]
    S2 --> V2{"Valid?"}
    V2 -- "No" --> R2["Rejected like above"]
    V2 -- Yes --> W["Recommendation rows (status SUGGESTED, linked to an existing course of the workspace when the title and a target skill match: any course, no approval step), recommendationsGeneratedAt set, notice to the trainee and to every PM"]
    W --> B["Suggested courses board for PMs (see 11)"]
```

The task chain is also described in the save results: a save that creates the next task returns `nextTasks`, so the agent finds it with `list_ai_tasks` (see [21](21-agent-loop-lease-and-silent-task.md)).

## What the trainee sees

```mermaid
sequenceDiagram
    actor T as Trainee
    participant W as Web /trainee/onboarding then /trainee/skill-analysis
    participant A as API /assessment/intakes/:id
    participant R as ExpertiseResultsPipeline
    participant D as DB

    T->>W: Open the results
    loop Every 30 seconds until all three are READY
        W->>A: POST /grade
        A->>R: ensureGraded
        R-->>W: READY or PREPARING or WAITING_FOR_PM
        W->>A: POST /skill-analysis
        W->>A: POST /recommendations
        Note over A,R: Each call only reads when the result exists. When the task is missing and nothing failed it queues the task (idempotent). A FAILED or CANCELLED task is not queued again: the page shows that a PM has to retry it.
    end
    W->>A: GET /skill-results, GET /grade, GET /recommendations
    A-->>W: marks, strengths, practice areas, suggested courses
    A-->>W: 409 "Assessment is not submitted." when it was not handed in
    alt Trainee asks for a retake
        T->>W: Request retake
        W->>A: POST /assessment/intakes/:id/retake
        A->>D: RetakeRequest PENDING
        A-->>W: 409 "Complete grading before requesting a retake." or "A newer assessment already exists."
    end
```

## PM tracker and retake decision

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/assessment (AssessmentTracker, PmAssessment)
    participant A as API /assessment
    participant D as DB

    PM->>W: Open the tracker
    W->>A: GET /assessment/overview (stage, integrity, search, paging)
    alt Unknown stage filter
        A-->>W: 400 "stage is not a known assessment stage."
    else OK
        A-->>W: One row per trainee with a stage
    end
    Note over W: Stages: no assessment, waiting for time and marks, waiting for questions, ready to start, in progress, handed in waiting for grading, graded waiting for suggestions, complete. A stage that waits on an AI task shows "preparing" or "waiting for a PM to retry it".
    PM->>W: Open a trainee
    W->>A: GET /assessment/users/:userId/submitted-attempts, GET /assessment/users/:userId/skill-profile, GET /intakes/:id/proctoring, GET /intakes/:id/submitted-answers
    PM->>W: Decide a retake request
    W->>A: PATCH /assessment/retakes/:id (approve true or false)
    alt Body has no approve boolean
        A-->>W: 400 "Provide an approve decision."
    else Request already decided or missing
        A-->>W: 404 "Retake request not found."
    else Approved
        A->>D: RetakeRequest USED, new ExpertiseVersion (version + 1) PENDING_CONFIGURATION
        Note over D: The retake restarts at 06: the trainee fills a short About you (PUT /intakes/:id/retake-intake), the PM sets time and marks, the question set task runs again.
    else Declined
        A->>D: RetakeRequest REJECTED
    end
    Note over A,D: Approved or declined, the same transaction saves one notice "Retake decided" for the trainee (link /trainee/onboarding when approved, /trainee/skill-analysis when declined). If the approval is then refused (409 "Previous assessment must be graded."), the notice is rolled back with the decision.
```

The retake request itself is not a stored notice. It is worked out whenever it is read: the PM sees it under "Retake requests" on `/pm/assessment` (and as "Retake requested" in the bell) until it is decided, and the trainee sees "Retake request sent". Only decisions made before the "Retake decided" notice existed are still worked out for the trainee ("Retake approved" or "Retake rejected"), so one decision never shows twice.

## Source

- Web: `apps/web/src/features/assessment/pages/AssessmentResults.tsx`, `SkillAnalysisPage.tsx`, `results-notice.ts` (`RESULTS_POLL_MS` 30000), `components/AssessmentTracker.tsx`, `tracker-stage.ts`, `pages/PmAssessment.tsx`
- API routes (`assessment.controller.ts`, `assessment-overview.controller.ts`, `expertise-skill-profile.controller.ts`): `POST` and `GET /assessment/intakes/:id/grade`, `/skill-analysis`, `/recommendations`, `GET /intakes/:id/skill-results`, `POST /intakes/:id/retake`, `PATCH /assessment/retakes/:id`, `GET /assessment/retakes`, `GET /assessment/overview`, `GET /assessment/users/:userId/skill-profile`, `GET /assessment/users/:userId/submitted-attempts`
- Services: `expertise-results-pipeline.ts`, `expertise-grading.service.ts`, `expertise-grading-core.ts`, `expertise-skill-analysis.service.ts`, `expertise-recommendations.service.ts`, `assessment-overview.service.ts`, `assessment-stage.ts`, `assessment.service.ts` (`requestRetake`, `decideRetake`)
- AI tasks: `ASSESSMENT_GRADING` (`expertise-grading.handler.ts`), `COURSE_SUGGESTIONS` (`expertise-course-suggestions.handler.ts`)
- DB: `ExpertiseVersion`, `ExpertiseAnswer`, `Recommendation`, `RetakeRequest`, `AiTask`, `AiTaskEvent`, `Notification`
