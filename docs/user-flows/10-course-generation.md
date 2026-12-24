# Course generation: outline, lessons, final assessment, drafts, cancel and retry

**User story:** As a PM, I want my Claude agent to write a whole course from a title, so that I get a reviewed course with lessons and a final assessment without writing it myself, and I want to see its progress and recover when something fails.

## The draft states

```mermaid
stateDiagram-v2
    [*] --> OUTLINING: POST /courses/generate (AiCourseDraft + task COURSE_OUTLINE)
    OUTLINING --> WRITING: outline saved, one COURSE_LESSON task per lesson
    WRITING --> ASSEMBLING: last lesson saved
    ASSEMBLING --> WRITING_ASSESSMENT: course built, no final assessment yet (task COURSE_ASSESSMENT)
    ASSEMBLING --> DONE: course already has its final assessment
    WRITING_ASSESSMENT --> DONE: final assessment saved, PM notified "Course ready"
    OUTLINING --> [*]: task cancelled, draft deleted
    WRITING --> [*]: a lesson or outline task cancelled, draft deleted
    DONE --> [*]
```

## Start and follow the generation

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/courses (RunningDraftCard)
    participant A as API /courses
    participant S as AiCourseService
    participant D as DB
    actor AG as Claude agent (MCP)

    PM->>W: Generate a course (title)
    W->>A: POST /courses/generate
    Note over A: Guards JwtAuthGuard, RolesGuard PM
    S->>D: Course with this title exists?
    alt Course exists
        A-->>W: The course itself
    else An open draft with this title exists
        A-->>W: draftId and its status (no second draft)
    else More than 3 generations in the last hour by this PM
        A-->>W: 429 "Too many courses generated in the last hour. Try again later."
    else New
        S->>D: Transaction: AiCourseDraft OUTLINING (5 modules of 4 lessons, 2 of 2 in dev) and AiTask COURSE_OUTLINE
        A-->>W: draftId, OUTLINING
        Note over S,D: Two requests for the same title at once: the unique index lets one in, the other gets the winner's draft. A title or slug clash gives 409 "Course title/slug already exists".
    end

    loop Every 15 seconds (and once when the page opens: GET /courses/drafts)
        W->>A: GET /courses/drafts/:id
        A-->>W: status, lessonsReady of lessonsTotal, waitingForPm, assessmentFailed, waitingLong
        A-->>W: 404 "Draft not found." (the draft was discarded): the card disappears
    end

    AG->>D: COURSE_OUTLINE: get_task_context (title, module and lesson counts), save_task_result (outline)
    Note over D: Outline not valid: validation_failed, attempts +1. Saved: draft WRITING, lesson rows, one COURSE_LESSON task each.
    AG->>D: For every lesson: get_task_context, save_task_result (markdown, code examples, references)
    Note over D: References that are not https or do not answer are dropped. The markdown is uploaded to storage. The lesson becomes READY. The last one moves the draft to ASSEMBLING.
    D->>D: afterCommit: assemble: YouTube lookups per module, create Course, Modules, Lessons
    D->>D: Draft WRITING_ASSESSMENT and task COURSE_ASSESSMENT queued (see 13)
    AG->>D: COURSE_ASSESSMENT: get_task_context, save_task_result (final assessment questions)
    D->>D: Course gets finalAssessment and duration, draft DONE, notice to the PM "The course X is ready to review" (link /pm/courses/:id)
    W-->>PM: Card turns into the course
```

If the assembly fails (an error is logged), the draft stays ASSEMBLING and the next `GET /courses/drafts/:id` builds it again.

## When something goes wrong

```mermaid
flowchart TD
    F["A task of the draft is FAILED (3 rejected saves, or the target is gone)"] --> N["Every PM gets a bell notice: AI task failed (link /pm/ai-tasks)"]
    F --> WP["GET /courses/drafts/:id: waitingForPm = true. The card shows Open the AI tasks page"]
    SIL["A task of the draft has had no agent activity for 10 minutes"] --> WL["waitingLong = true. The card says Your Claude agent is not running, See how to start it (/pm/ai-tasks)"]
    WP --> PG["PM opens /pm/ai-tasks (see 22)"]
    WL --> PG
    PG --> RT["Retry: POST /pm/ai-tasks/:id/requeue"]
    PG --> CN["Cancel: POST /pm/ai-tasks/:id/cancel"]
    RT --> R1{"Task FAILED or CANCELLED, and no other open task for the target?"}
    R1 -- Yes --> Q["Task QUEUED again, attempts 0"]
    R1 -- "Not requeueable, kind unsupported, or another open task exists" --> E1["409 with the reason"]
    CN --> C1{"Task QUEUED or CLAIMED?"}
    C1 -- No --> E2["409 Only a queued or claimed task can be cancelled."]
    C1 -- "Yes, kind COURSE_OUTLINE or COURSE_LESSON while the draft is OUTLINING or WRITING" --> DISC["Draft, lesson drafts and all open tasks of it are deleted with their events. No retry is possible. The card gets 404 and goes away."]
    C1 -- "Yes, any other task (for example COURSE_ASSESSMENT)" --> KEEP["Task CANCELLED and kept. Retry is possible."]
```

The cancel dialog on `/pm/ai-tasks` warns about the delete before the PM confirms (`cancelWarning` in `features/ai-tasks/task-state.ts`).

To get a discarded course again, the PM generates it from the Suggested courses board ([11](11-suggested-courses-board.md)) or the Generate button.

## Source

- Web: `apps/web/src/app/pm/courses/page.tsx`, `features/course-roadmap/components/RunningDraftCard.tsx`, `generate-progress.ts` (`COURSE_POLL_MS` 15000), `api.ts`; `features/ai-tasks/components/ai-tasks-page.tsx`, `task-state.ts`
- API routes (`course.controller.ts`): `POST /courses/generate`, `GET /courses/drafts`, `GET /courses/drafts/:id`; (`ai-task-pm.controller.ts`): `POST /pm/ai-tasks/:id/requeue`, `POST /pm/ai-tasks/:id/cancel`
- Services: `ai-course.service.ts` (`start`, `getDraft`, `assemble`, `finishDraft`), `course-draft-cancel.ts`, `ai-tasks/ai-task.service.ts` (`requeue`, `cancel`)
- AI tasks: `COURSE_OUTLINE` (`course-outline.handler.ts`), `COURSE_LESSON` (`course-lesson.handler.ts`), `COURSE_ASSESSMENT` (`course-assessment.handler.ts`)
- DB: `AiCourseDraft`, `AiCourseLessonDraft`, `Course`, `CourseModule`, `LessonContent`, `AiTask`, `AiTaskEvent`, `Notification`; storage: `supabase-storage.service.ts`
