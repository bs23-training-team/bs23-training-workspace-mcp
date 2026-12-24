# Suggested courses board: generate, assign with a due date, dismiss

**User story:** As a PM, I want one board of the courses the Skill Assessments suggested, grouped by title with the trainees who need each one, so that I can generate a missing course, assign it to several trainees with a due date, or dismiss a suggestion I do not want.

The suggestions come from the `COURSE_SUGGESTIONS` AI task ([08](08-skill-assessment-grading-suggestions-and-tracker.md)). The board is a section of `/pm/courses` (`SuggestedCoursesSection`).

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/courses (SuggestedCoursesSection)
    participant A as API /assessment/suggestions
    participant S as SuggestedCoursesService
    participant C as CourseService
    participant D as DB (Recommendation, CourseAssignment, Notification)

    PM->>W: Open /pm/courses
    W->>A: GET /assessment/suggestions
    Note over A: Guards JwtAuthGuard, RolesGuard PM
    S->>D: SUGGESTED rows of active trainees of this workspace
    S->>C: Courses with the same normalized title, trainees already assigned, open drafts
    A-->>W: One card per title: trainees, priority, status (no course yet, being written, course ready)

    alt No course for this title yet
        PM->>W: Generate
        W->>W: Starts the course generation of flow 10 with that title
    end

    PM->>W: Pick trainees and a due date, Assign
    W->>A: POST /assessment/suggestions/assign (courseId, userIds, dueDate)
    alt Body not valid (no trainee, more than 50, bad dueDate)
        A-->>W: 400
    else A trainee has no suggestion for this course, or is archived
        A-->>W: 400 "Every trainee must have this course suggested to them."
    else The course has no final assessment yet
        A-->>W: 409 "This course's final assessment is not written yet."
    else OK
        S->>D: One transaction: for every trainee not yet assigned create CourseAssignment (source DIRECT, dueDate) and a notice "New course assigned" (link /trainee/roadmap/:courseId). Their SUGGESTED rows become APPROVED with the course linked.
        A-->>W: assigned count and skipped count (already assigned)
    end

    PM->>W: Dismiss a card
    W->>A: POST /assessment/suggestions/dismiss (key = normalized title)
    alt Title not on the board
        A-->>W: 404 "This suggested course is not on the board."
    else An agent is writing this course
        A-->>W: 409 "This course is being written. Cancel it first, then dismiss it."
    else OK
        S->>D: Every SUGGESTED row of that title becomes DISMISSED
        A-->>W: dismissed count
    end
```

Notes from the code:

- The due date is a calendar day `YYYY-MM-DD`. Today is allowed; a date in the past is refused by `parseDueDate` (400 "dueDate must not be in the past."). A badly formed date gives 400 "dueDate must be a date as YYYY-MM-DD." or "dueDate must be a real calendar day.".
- Assigning the same trainee again is not an error: the existing assignment is returned and no second notice is sent.
- Dismissing changes only the board. The trainees still see their own suggestions, and an existing course stays.

## Assign or remove by hand (course page)

```mermaid
flowchart LR
    P["PM on /pm/courses (AssignCourseControl)"] --> L["GET /courses/:id/assignments"]
    P --> A1["POST /courses/:id/assignments (userId; the API also accepts dueDate, this control does not send one)"]
    P --> U1["DELETE /courses/:id/assignments/:userId"]
    A1 --> V{"Checks"}
    V -- "Course or user not in the workspace" --> E1[404]
    V -- "User archived" --> E2["400 This user is archived."]
    V -- "No final assessment yet" --> E3["409 This course's final assessment is not written yet."]
    V -- OK --> OK1[("CourseAssignment and a notice to the trainee")]
    U1 --> R1{"Assignment exists?"}
    R1 -- No --> E4["404 Assignment not found"]
    R1 -- Yes --> OK2[("Deleted, 204")]
```

## Source

- Web: `apps/web/src/features/course-roadmap/components/SuggestedCoursesSection.tsx`, `SuggestedRowView.tsx`, `AssignCourseControl.tsx`, `suggested-courses.ts`, `api.ts`
- API routes: `GET /assessment/suggestions`, `POST /assessment/suggestions/assign`, `POST /assessment/suggestions/dismiss` (`assessment/suggested-courses.controller.ts`, `suggested-courses.dto.ts`, `suggested-courses.service.ts`); `GET` and `POST /courses/:id/assignments`, `DELETE /courses/:id/assignments/:userId` (`course/course.controller.ts`, `course.service.ts` `assignCourse`, `unassignCourse`)
- DB: `Recommendation`, `CourseAssignment`, `Notification`, `AiCourseDraft`
