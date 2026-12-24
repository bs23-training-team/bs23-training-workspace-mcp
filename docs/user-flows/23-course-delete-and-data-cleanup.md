# Course delete and data clean-up

**User story:** As a PM, I want to delete a course I no longer need, after seeing what it removes, and I want old unusable data (cancelled course tasks, dead tokens) cleaned up, so that the workspace stays tidy without leaving half-deleted records behind.

## Delete a course (PM, web)

```mermaid
sequenceDiagram
    actor PM
    participant W as Web (CourseRoadmapView, DeleteCourseDialog)
    participant A as API /courses (JwtAuthGuard, RolesGuard Roles PM)
    participant S as CourseDeletionService
    participant D as DB (one transaction)
    participant F as File storage (lesson files)

    PM->>W: Press Delete course on the course page
    W->>A: GET /courses/:id/delete-impact
    alt Not a PM
        A-->>W: 403
    else Course not in this workspace
        A-->>W: 404 "Course not found"
    else OK
        A-->>W: assignees, traineesStarted, finalAssessmentAttempts
        W-->>PM: Dialog "This cannot be undone" with the numbers in words. XP and badges already earned stay
    end

    PM->>W: Type the course title exactly
    Note over W: The red Delete course button stays off until the typed title matches (canDeleteCourse)
    W->>A: DELETE /courses/:id
    alt 401
        A-->>W: 401 (the web client renews the cookies once, then asks again)
    else Not a PM
        A-->>W: 403
    else Course not found
        A-->>W: 404 "Course not found"
    else A draft of this course is still being built (status ASSEMBLING or WRITING_ASSESSMENT)
        A-->>W: 409 "This course is still being built by your Claude agent. Wait for it to finish, or cancel the task, then delete the course."
    else OK
        S->>D: Delete, children first: AI tasks and events, course drafts and lesson drafts, notifications, final assessments and events
        S->>D: Attempts with integrity events, appeals and responses, questions, options, rubrics, completion events, question sets
        S->>D: Lesson progress, learner topic states, module prerequisites, lessons, modules, assignments
        S->>D: Recommendations deleted, unlinked or reset to SUGGESTED, then the course row
        D-->>S: Counts per table
        S->>F: Delete the lesson files (after the commit)
        opt Some files cannot be deleted
            S-->>S: Logged as a warning with the paths. The course is already gone
        end
        A-->>W: 204 No Content
        W-->>PM: Toast "The course was deleted." then the PM is sent to /pm/courses
    end
```

## Cancelling or discarding a draft before the course exists

```mermaid
flowchart TD
    A[Course being written by the agent] --> B{PM action}
    B -->|Discard the draft in the drafts list| C[See 10-course-generation.md: draft and its tasks removed]
    B -->|Cancel the outline or lesson task on the AI tasks page| D[Draft and its lessons are deleted for good, the task goes with its events]
    B -->|Cancel the final assessment task| E[Task is CANCELLED and kept; the course stays without a written final assessment]
    B -->|Delete the finished course| F[Delete flow above]
    A --> G{Delete while status is ASSEMBLING or WRITING_ASSESSMENT?}
    G -->|yes| H[409: wait for the agent or cancel the task first]
```

## Operator commands (no HTTP, run from a terminal)

These are command-line programs. None of them is reachable from the web app or from `/mcp`.

```mermaid
flowchart TD
    OP[Operator with access to the server and its database settings] --> C1[ai-tasks/cli/cleanup-cancelled-course-tasks.ts]
    C1 --> C1a{--apply given?}
    C1a -->|no, default| C1b[Dry run: prints cancelled COURSE_OUTLINE and COURSE_LESSON tasks whose draft is gone, their events, and the kept final-assessment tasks. Changes nothing]
    C1a -->|yes| C1c[Deletes those tasks and their events. Cancelled COURSE_ASSESSMENT tasks are never deleted]
    OP --> C2[identity/cli/archive-departed-users.ts]
    C2 --> C2a{--yes given?}
    C2a -->|no| C2b[Counts the users it would archive]
    C2a -->|yes| C2c[Archives users whose departure date has passed and signs them out]
    C2 -.-> C2d[unverified: the file says to schedule it once a day, but no scheduler for it exists in the repo]
    OP --> C3[assessment/cli/submit-expired-assessments.ts]
    C3 --> C3a[Worker that submits Skill Assessment attempts whose deadline passed, see 07-skill-assessment-taking.md]
    C3 -.-> C3b[unverified: how and where it runs in a deployed environment]
    OP --> C4[identity/cli/provision-initial-pm.ts]
    C4 --> C4a[Creates the first PM and workspace. Refuses once any PM exists. Needs --yes]
```

## Clean-up that happens inside the API

```mermaid
sequenceDiagram
    actor PM
    participant A as API /mcp-tokens
    participant S as McpTokensService
    participant D as DB (McpToken)
    PM->>A: GET /mcp-tokens or POST /mcp-tokens
    A->>S: list or create
    S->>D: deleteMany this PM's tokens that are expired or marked revoked
    Note over S,D: Revoke itself deletes the row (DELETE /mcp-tokens/:id), see 20-mcp-token-create-and-revoke.md
```

## Source

- Web: `apps/web/src/features/course-roadmap/components/DeleteCourseDialog.tsx`, `CourseRoadmapView.tsx` (`DeleteCourseControl`), `delete-course.ts` (`canDeleteCourse`, `impactSentence`), `api.ts` (`fetchCourseDeleteImpact`, `deleteCourse`)
- API: `apps/api/src/modules/course/course.controller.ts` (`GET /courses/:id/delete-impact`, `DELETE /courses/:id`, both `@Roles('PM')`), `course-deletion.service.ts` (`impact`, `delete`, `BUSY_DRAFT_STATUSES`), `supabase-storage.service.ts` (`deleteLessonFiles`), `course-draft-cancel.ts`
- CLI: `apps/api/src/modules/ai-tasks/cli/cleanup-cancelled-course-tasks.ts` with `ai-tasks/cleanup-cancelled-course-tasks.ts` (`planCleanup`, `applyCleanup`), `identity/cli/archive-departed-users.ts`, `assessment/cli/submit-expired-assessments.ts`, `identity/cli/provision-initial-pm.ts`
- API: `apps/api/src/modules/mcp-tokens/mcp-tokens.service.ts` (`purgeUnusable`)
