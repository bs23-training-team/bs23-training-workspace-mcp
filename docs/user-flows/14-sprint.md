# Daily sprint (trainee) and sprint sheets (PM)

**User story:** As a trainee, I want to list my tasks for the day, say who a task was done for, and submit the sprint before the cutoff, so that my day counts and I earn XP for submitting on time. As a PM, I want a weekly sheet per team and sprint reports, so that I can follow every trainee's day.

## Trainee: board, tasks, carry forward, submit

```mermaid
sequenceDiagram
    actor T as Trainee
    participant W as Web /trainee/daily-sprint (DailySprintPage)
    participant A as API /sprint (Roles USER)
    participant S as SprintService
    participant D as DB (SprintTask, SprintSubmission)
    participant X as XpLedgerPort and GrowthTriggers (growth-core)

    T->>W: Open the page
    W->>A: POST /sprint/carry-forward (today)
    S->>D: Copy yesterday's open tasks (once, the unique carriedFromId decides)
    A-->>W: 422 "This account is archived" for an archived trainee. The board still loads.
    W->>A: GET /sprint/board, GET /sprint/summary, GET /sprint/history

    T->>W: Add a task (title, description, planned hours)
    W->>A: POST /sprint/tasks
    alt A field fails its check (for example no title)
        A-->>W: 422
    else OK
        S->>D: SprintTask
        A-->>W: 201
    end

    T->>W: Edit or delete a task
    W->>A: PATCH or DELETE /sprint/tasks/:id
    alt Not the trainee's own task
        A-->>W: 404 "No such task"
    else OK
        A-->>W: 200, or 204 for a delete (soft delete)
    end

    T->>W: Submit the sprint
    W->>A: POST /sprint/submit
    alt Archived trainee
        A-->>W: 422 "This account is archived"
    else Already submitted today
        A-->>W: 409 "You have already submitted your sprint for today"
    else OK
        S->>D: SprintSubmission for today. onTime = submitted strictly before the cutoff of the workspace XpRule (09:59 is on time for a 10:00 cutoff).
        alt On time
            S->>X: awardOnTimeSprint in the same transaction (XP event, see 17)
        end
        S->>X: After commit: afterSprint re-checks the streak (a new 5-day milestone adds its XP at once, see 17) and the automatic badges (never throws)
        A-->>W: 201 date, submittedAt, onTime, xpAwarded
    end
```

Sprint errors are answered by `SprintErrorFilter` with a code: 401, 403, 404, 409, and 422 for a failed DTO (not 400).

## No task owner or category

A sprint task has no owner and no category. E11 removed both, with the owner verification that came with them: the owner list route (`GET /sprint/task-owners`), the owner reply route (`POST /pm/sprint/tasks/:id/owner-reply`), the 24 hour no-reply check and the notices about an owner's answer. The database table `TaskOwner` and the task columns for them were dropped by the migration `drop_unused_schema`. A client that still sends `category` or `ownerId` has them ignored (the request validation drops fields it does not know). Every open task can be edited and carried forward, whatever it was before.

The sprint XP review is not part of this and stays: the on-time XP of a submitted sprint is awarded at once, and a PM can still reverse it with a reason, which sends the trainee an "XP decisions" notice (see [17](17-engagement-and-gamification.md)).

## PM: sprint sheets and reports

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/daily-sprints (PmDailySprintsPage)
    participant A as API /pm/sprint (Roles PM)
    participant S as PmSheetService
    participant D as DB (SprintWeek, DsSheetCell)

    PM->>W: Pick a team
    W->>A: GET /directory/teams, then GET /pm/sprint/weeks?teamId
    PM->>W: Add a sprint week (a Monday)
    W->>A: POST /pm/sprint/weeks
    alt Date is not a Monday
        A-->>W: 422 WEEK_START_NOT_MONDAY
    else The team already has that week
        A-->>W: 409 "That team already has a sprint week for that Monday"
    else Team of another workspace
        A-->>W: 403 "Team not found in your workspace"
    else OK
        S->>D: SprintWeek (201)
    end
    W->>A: GET /pm/sprint/weeks/:id/sheet
    PM->>W: Edit a cell
    W->>A: PUT /pm/sprint/cells (weekId, userId, date, column, value, expectedVersion)
    alt User not in the team of the week
        A-->>W: 403 "That user is not a member of the team this week belongs to"
    else Cell changed by somebody else since it was read
        A-->>W: 409 CELL_CONFLICT with the current value. The PM keeps theirs or takes the current one.
    else OK
        S->>D: DsSheetCell saved with the next version
    end
    PM->>W: Export
    W->>A: GET /pm/sprint/weeks/:id/export (xlsx)
    PM->>W: Reports
    W->>A: GET /pm/sprint/reports (daily, weekly, bi-weekly or monthly)
```

The PM also reads one trainee's sprint on the trainee profile: `GET /pm/sprint/users/:userId/summary` and `/board`.

## No meeting banner

The banner of the next DS meeting on the daily sprint page and on the trainee dashboard, and its route `GET /sprint/meeting`, were removed (E11). It read the `DsMeeting` table, which nothing ever wrote, so it never showed a meeting; the route now answers 404 and the table is dropped. `GET /attendance/meetings`, the list of meetings a trainee attended (see [15](15-attendance-leave-and-reconciliation.md)), is a different thing and stays.

## Source

- Web: `apps/web/src/features/sprint/pages/DailySprintPage.tsx`, `PmDailySprintsPage.tsx`, `components/excel-sheet.tsx`, `api.ts`
- API routes: `GET /sprint/board`, `POST /sprint/tasks`, `PATCH` and `DELETE /sprint/tasks/:id`, `POST /sprint/carry-forward`, `POST /sprint/submit`, `GET /sprint/summary`, `/history` (`sprint/sprint.controller.ts`); `GET` and `POST /pm/sprint/weeks`, `GET /pm/sprint/weeks/:id/sheet`, `PUT /pm/sprint/cells`, `GET /pm/sprint/weeks/:id/export` (`pm-sheet.controller.ts`); `GET /pm/sprint/reports` (`pm-reports.controller.ts`); `GET /pm/sprint/users/:userId/summary` and `/board` (`pm-user-sprint.controller.ts`)
- Services: `sprint.service.ts`, `pm-sheet.service.ts`, `pm-user-sprint.service.ts`, `http/sprint-error.filter.ts`
- DB: `SprintTask`, `SprintSubmission`, `SprintWeek`, `DsSheetCell`, `XpEvent` (written through the XP ledger port)
