# Course final assessment and PM grade confirmation

**User story:** As a trainee who finished every lesson of a course, I want to take the course's final assessment, so that my PM can see what I learned. As a PM, I want to review and confirm the AI's marks before the trainee sees a result, so that no mark reaches a trainee without a person checking it.

## The question set of a course

```mermaid
flowchart TD
    A["AI course draft assembled (flow 10)"] --> Q["Task COURSE_ASSESSMENT queued"]
    C["A learner finishes the course and the course has no set"] --> Q2["ensureForLearner: queue COURSE_ASSESSMENT, learner sees PREPARING"]
    Q --> AG["Agent: get_task_context (module titles, lessons), save_task_result (questions)"]
    Q2 --> AG
    AG --> V{"Valid? Fixed counts per question type, every topic is a module title, total time 5 to 240 minutes"}
    V -- "validation_failed" --> RJ["Attempts +1. 3 in a row: FAILED, bell notice to every PM, PM retries on /pm/ai-tasks"]
    V -- "target_not_ready (course gone or set exists)" --> FL["FAILED at once"]
    V -- Yes --> SV["Course.finalAssessment and finalAssessmentDurationMin saved. For an AI draft: draft DONE and notice Course ready."]
    SV --> AC["afterCommit: createForWaitingLearners: every assigned learner who already finished every lesson gets a final assessment"]
```

A course cannot be assigned to a trainee until its set exists (409 "This course's final assessment is not written yet.", see [11](11-suggested-courses-board.md)). On the PM course page `GET /courses/:id/final-assessment` shows WRITING, READY (counts only), FAILED (link to the AI tasks page) or not requested.

## The trainee takes it

```mermaid
sequenceDiagram
    actor T as Trainee
    participant W as Web /trainee/final-assessment (MyFinalAssessmentPage)
    participant L as API POST /learning/lessons/:id/complete
    participant F as CourseAssessmentService.ensureForLearner
    participant A as API /me/final-assessments
    participant D as DB (FinalAssessment, Notification, AiTask)

    T->>L: Completes the last lesson
    L->>F: Same transaction
    F->>D: Assigned? Every lesson complete? Already has one?
    alt Not assigned or not complete or already exists
        F-->>L: Nothing is created
    else The course has no question set yet
        F->>D: Queue COURSE_ASSESSMENT (learner sees PREPARING)
    else OK
        F->>D: Create FinalAssessment (period COURSE, one per trainee and course) and the notices: to the trainee "Final assessment" (link /trainee/final-assessment), to every PM "Final assessment ready"
    end

    T->>W: Open My Progress Check, Start
    W->>A: POST /:id/start, then PUT /:id/answers every 8 seconds, POST /:id/events, POST /:id/submit
    Note over W,A: The same page and routes as the Progress Check in flow 09, including 409 and 429 answers.
    A->>D: On hand in (or time up): status SUBMITTED. Written questions: queue PROGRESS_REPORT. None: report built at once. Notice to every PM "Progress Check handed in".
```

## Report, PM confirmation, and what the trainee sees

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/final-assessment (ReviewGrades)
    participant A as API /pm/ai-assessment/assessments
    participant S as FinalAssessmentService
    participant D as DB
    actor AG as Claude agent (MCP)
    actor T as Trainee

    AG->>D: PROGRESS_REPORT: save_task_result
    D->>D: Course final: report and agentReport stored as a draft (the agent's copy is never changed)
    D->>D: Notice to every PM "Final assessment ready for review"
    PM->>W: Open the assessment, change marks if needed, Confirm
    W->>A: POST /:id/confirm (marks changed by the PM)
    alt Not a course final
        A-->>W: 409 "Only the final assessment of a course is confirmed by a PM."
    else Already confirmed
        A-->>W: 409 "The grades were already confirmed."
    else Not handed in or no report yet
        A-->>W: 409 "There is no report to confirm yet."
    else A mark is not valid (not a list, unknown question, or a multiple choice question)
        A-->>W: 400 with the reason
    else OK
        S->>D: Transaction: the server recomputes every per-question result and the score, report saved, reportConfirmedAt and PM id set, AiTaskEvent REVIEWED (counts only), notice to the trainee "Final assessment result"
        A-->>W: The detail (read only from now on)
        opt The verdict is READY_FOR_INDUSTRY (70 points or more)
            S->>D: After the commit: XpEvent FINAL_ASSESSMENT, AWARDED at once, one per learner and final assessment (growth-core's RewardService, see 17). A lower verdict gives no XP. A failure to add the XP is logged and the confirm stands.
        end
    end
    T->>W: Dashboard and roadmap show the result only when reportConfirmedAt is set
    Note over A,D: Other PM actions on the same page: Write the report again (POST /:id/report, 409 "It is not handed in yet."), Close it (POST /:id/close, only after the deadline), Take it back (DELETE, only before Start, 204).
```

## Source

- Web: `apps/web/src/features/ai-assessment/pages/MyFinalAssessmentPage.tsx`, `FinalAssessmentPage.tsx`, `components/review-grades.tsx`, `review-marks.ts`, `report-state.ts`; `features/course-roadmap/components/CourseFinalAssessments.tsx`, `final-assessment-state.ts`
- API routes: `GET /courses/:id/final-assessment` (`course.controller.ts`); `POST /pm/ai-assessment/assessments/:id/confirm`, `/report`, `/close`, `DELETE /assessments/:id`; `GET`, `POST`, `PUT` under `/me/final-assessments` (`ai-assessment.controller.ts`)
- Services: `course/course-assessment.service.ts` (`ensureForLearner`, `createForWaitingLearners`, `viewsFor`), `ai-assessment/final-assessment.service.ts` (`confirm`, `awardCourseFinal`), `course-final-review.ts`
- AI tasks: `COURSE_ASSESSMENT` (`course/course-assessment.handler.ts`), `PROGRESS_REPORT` (`ai-assessment/progress-report.handler.ts`)
- DB: `Course`, `FinalAssessment`, `FinalAssessmentEvent`, `AiTask`, `AiTaskEvent`, `Notification`, `XpEvent`
