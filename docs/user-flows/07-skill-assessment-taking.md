# Skill Assessment, part 2: taking it

**User story:** As a trainee, I want to answer the questions in a timed page that saves my work as I go, so that a lost connection or a closed tab does not cost me my answers.

```mermaid
sequenceDiagram
    actor T as Trainee
    participant W as Web /trainee/onboarding (SkillQuiz)
    participant A as API /assessment/intakes/:id
    participant D as DB (ExpertiseVersion, ExpertiseAnswer, ProctoringViolation)
    participant J as Worker: cli/submit-expired-assessments.ts (separate process)

    T->>W: Press Start
    W->>A: POST /intakes/:id/start
    alt Not READY_TO_START, or question set incomplete
        A-->>W: 409 "Assessment is not ready to start." or "...needs a complete question set before it can start."
    else Retake without the new About you
        A-->>W: 409 "Submit About you before starting the retake."
    else OK
        A->>D: status IN_PROGRESS, startedAt = now (one request wins)
        A-->>W: timer
    end

    W->>A: GET /intakes/:id/question-set, GET /intakes/:id/answers, GET /intakes/:id/timer
    alt Time is already over when the page opens
        W->>A: POST /intakes/:id/submit
    end

    loop While answering
        T->>W: Pick an option (multiple choice)
        W->>A: PUT /intakes/:id/answers/:questionId (at once)
        T->>W: Type a written answer
        Note over W: Saved about 1 second after the last key, when the box loses focus, or when the page changes. One save at a time, in order. A failed save is retried twice, 3 seconds apart, then the page says it could not save.
        W->>A: PUT /intakes/:id/answers/:questionId
        T->>W: Clear answer
        W->>A: DELETE /intakes/:id/answers/:questionId
        A-->>W: 409 "Assessment time has expired." or "Assessment is no longer in progress."
    end

    par Integrity events
        W->>A: POST /intakes/:id/proctoring (AWAY, QUESTION_COPY or ANSWER_PASTE)
        A->>D: ProctoringViolation row, once per eventId
        Note over A,D: Events are recorded for the PM report only. The code does not submit the test because of them.
    end

    alt Trainee presses Hand in and confirms
        W->>A: POST /intakes/:id/submit
        Note over W: First the page flushes the last written answer. If that fails it shows "Your last written answer could not be saved..." and does not submit.
        A->>D: status SUBMITTED, missing answers stored as skipped, grading starts in the same transaction (see 08)
    else Time runs out while the page is open
        W->>A: POST /intakes/:id/submit
    else Page is closed, time runs out, and the worker is running
        J-->>D: unverified that it runs: every 5 seconds find IN_PROGRESS versions past the deadline
        J-->>D: unverified that it runs: submitExpired sets SUBMITTED, endReason TIME_UP, grading starts
    end
```

Details from the code:

- Roles: all routes here are for the trainee (`@Roles('USER')`).
- `GET /intakes/:id/timer` returns the remaining time; the deadline is `startedAt + durationMin`.
- A question set without questions makes the submit fail with 409 "Assessment has no allocated questions."
- The deadline sweep is not part of the API process. It is the operator command `apps/api/src/modules/assessment/cli/submit-expired-assessments.ts` (package script `assessment:worker`, which runs the built file): with `--once` it sweeps one time, without it it keeps sweeping every 5 seconds (`ExpertiseSubmissionJob.run`). Whether and where it runs in a deployment is not defined in the repo (unverified). Without it, a trainee who closes the tab is submitted when the page is opened again (the page sends the submit when the timer is over).

## Source

- Web: `apps/web/src/features/assessment/components/skill-quiz.tsx`, `pages/OnboardingPage.tsx`, `api.ts`
- API routes (`assessment.controller.ts`): `POST /assessment/intakes/:id/start`, `GET /assessment/intakes/:id/timer`, `GET /assessment/intakes/:id/question-set`, `GET /assessment/intakes/:id/answers`, `PUT` and `DELETE /assessment/intakes/:id/answers/:questionId`, `POST /assessment/intakes/:id/proctoring`, `POST /assessment/intakes/:id/submit`
- Services: `expertise-timer.service.ts`, `expertise-answers.service.ts`, `expertise-proctoring.service.ts`, `expertise-submission.service.ts`, `expertise-submission.job.ts`, `cli/submit-expired-assessments.ts`
- DB: `ExpertiseVersion`, `ExpertiseAnswer`, `ExpertiseQuestion`, `ProctoringViolation`
