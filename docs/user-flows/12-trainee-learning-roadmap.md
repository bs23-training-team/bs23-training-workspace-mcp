# Trainee learning roadmap and module unlock order

**User story:** As a trainee, I want to see the courses my PM assigned to me and work through them module by module, so that I always know what comes next, and I cannot skip ahead of the material.

```mermaid
sequenceDiagram
    actor T as Trainee
    participant W as Web /trainee/roadmap (pages under /trainee/roadmap/:courseId)
    participant C as API /courses (CourseController)
    participant L as API /learning (LearningController)
    participant D as DB (CourseAssignment, LessonProgress, CompletionEvent, LearnerTopicState, XpEvent)

    T->>W: Open My roadmap
    W->>C: GET /courses/assigned/ids (Roles USER)
    loop For every assigned course
        W->>C: GET /courses/:id
        Note over C: Not assigned: 403 (assertAssignedTo). The course is returned with every module marked locked or open, the due date, and the state of the final assessment.
    end
    Note over W: A course that answers 404 (deleted meanwhile) is skipped. If none loads, the page shows the error.

    T->>W: Open a module
    alt Module is locked
        W-->>T: The module page shows it locked (Finish the previous module to unlock this one)
    else Module is open
        W->>L: GET /learning/roadmap/:courseId/topics/:moduleId (progress of the topic)
        L-->>W: 403 "Finish the previous module to unlock this one." if it is locked, 404 "Topic not found." if it is not in the course
    end

    T->>W: Open a lesson
    W->>C: GET /courses/lessons/:lessonId
    alt Lesson of a course not assigned, or not found
        C-->>W: 404 "Lesson not found"
    else Module still locked
        C-->>W: 403 "Finish the previous module to unlock this one."
    else OK
        C-->>W: The markdown and references (read from storage)
    end

    T->>W: Mark as done
    W->>L: POST /learning/lessons/:lessonId/complete
    alt Lesson not in the workspace
        L-->>W: 404 "Lesson not found."
    else Course not assigned
        L-->>W: 403 "You are not assigned to this course."
    else Module locked
        L-->>W: 403 "Finish the previous module to unlock this one."
    else OK
        L->>D: Transaction (one writer per learner): LessonProgress (first time only), CompletionEvent LESSON_COMPLETED
        L->>D: If this was the first completion: ensureForLearner (the final assessment, see 13)
        L->>D: If it was the last open lesson of the module (any order): LearnerTopicState MASTERED and CompletionEvent TOPIC_MASTERED, in the same transaction
        L->>D: After the commit, once for this learner and module: XpEvent VERIFIED_MODULE (through growth-core's RewardService, see 17). AWARDED at once while the day's module XP stays within the daily cap (default 30 XP); the event that would pass the cap is saved PENDING for a PM to decide, whole and never split.
        L-->>W: completed, completedAt
        Note over W: A second press changes nothing: the first completion time is kept, and no second mastery or XP is written. The module stays MASTERED even when its XP waits for a PM. A failure to add the XP is logged and the lesson stays completed.
    end
```

## The unlock rule

```mermaid
flowchart LR
    M1["Module 1 (lowest order)"] --> O1["Always open"]
    M2["Module N"] --> Q{"Every lesson of module N-1 completed?"}
    Q -- Yes --> OPEN["Open"]
    Q -- No --> LOCK["Locked"]
    E["A module with no lessons"] --> DONE["Counts as complete"]
    S["Topic state SELF_DONE or SKIPPED"] --> NO["Never unlocks the next module"]
```

Facts from `course/module-unlock.ts`: only a completed lesson counts. A PM never meets the lock (the PM pages `/pm/courses/:courseId/...` read the course directly). No route sets a topic state (`PUT /learning/topics/:moduleId/state` was removed). Learning itself sets the state `MASTERED` and writes one `TOPIC_MASTERED` completion event at the moment the last lesson of a module is completed (a module with no lessons is never mastered this way). A PM reversing the module XP on the Gamification page takes back only the XP; the topic stays mastered, and the same learner never gets the module XP a second time. Module XP and mastery are not added for modules that were finished before this change. The roadmap and the PM's learner view read the state: the trainee roadmap shows lesson progress, the PM's learner view shows "Mastered", the "Modules mastered" count and "Modules mastered %". A state already stored as `SELF_DONE` or `SKIPPED` stays as it is.

There is no route that reads every course of a trainee at once: the web reads one course at a time (`GET /learning/roadmap/:courseId`). `LearningService.getRoadmap` (all assigned courses) stays for the trainee dashboard, the user summary and the PM's learner roadmap below.

## The PM's view of one trainee

On `/pm/trainees/:id` the PM reads `GET /learning/users/:userId/roadmap` (Roles PM) and `GET /assessment/users/:userId/skill-profile`.

## Source

- Web: `apps/web/src/app/trainee/roadmap/page.tsx`, `[courseId]/page.tsx`, `modules/[moduleId]/page.tsx`, `lessons/[lessonId]/page.tsx`; `features/course-roadmap/components/CourseRoadmapView.tsx`, `ModuleView.tsx`, `LessonView.tsx`; `features/learning/api.ts`, `components/learner-lesson-actions.tsx`
- API routes: `GET /courses/assigned/ids`, `GET /courses/:id`, `GET /courses/lessons/:lessonId` (`course/course.controller.ts`); `GET /learning/roadmap/:courseId`, `.../topics/:moduleId`, `.../lessons/:lessonId`, `POST /learning/lessons/:lessonId/complete` (`learning/learning.controller.ts`); `GET /learning/users/:userId/roadmap` (`learning/pm-learner`)
- Services: `learning/learning.service.ts` (`completeLesson`), `course/module-unlock.ts`, `course/course.service.ts`
- DB: `CourseAssignment`, `CourseModule`, `LessonContent`, `LessonProgress`, `CompletionEvent`, `LearnerTopicState`
