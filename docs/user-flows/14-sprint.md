# Daily sprint (trainee) and sprint sheets (PM)

**User story:** As a trainee, I want to list my tasks for the day, send some for verification and submit the sprint before the cutoff, so that my day counts and I earn XP for submitting on time. As a PM, I want a weekly sheet per team and sprint reports, so that I can follow every trainee's day.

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
    S->>D: Copy yesterday's open tasks that had no owner reply (once, the unique carriedFromId decides)
    A-->>W: 422 "This account is archived" for an archived trainee. The board still loads.
    W->>A: GET /sprint/board, GET /sprint/task-owners (LND and SBU), GET /sprint/meeting, GET /sprint/summary, GET /sprint/history

    T->>W: Add a task (title, optionally a category and an owner)
    W->>A: POST /sprint/tasks
    alt Category without an owner, or an owner without a category
        A-->>W: 422 "A task has either both a category and an owner, or neither"
    else Owner not found
        A-->>W: 404 "No such task owner"
    else Owner inactive
        A-->>W: 422 "That task owner is not active"
    else Owner does not verify this category
        A-->>W: 422 "That task owner does not verify tasks of this category"
    else OK
        S->>D: SprintTask (verification PENDING when there is an owner)
        A-->>W: 201
    end

    T->>W: Edit or delete a task
    W->>A: PATCH or DELETE /sprint/tasks/:id
    alt Not the trainee's own task
        A-->>W: 404 "No such task"
    else The owner already replied
        A-->>W: 422 "Cannot edit a task after the owner has replied"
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
        S->>X: After commit: afterSprint re-checks the streak and automatic badges (never throws)
        A-->>W: 201 date, submittedAt, onTime, xpAwarded
    end
```

Sprint errors are answered by `SprintErrorFilter` with a code: 401, 403, 404, 409, and 422 for a failed DTO (not 400).

## The owner reply

A task sent to an owner (`LND` or `SBU` kind) waits for the answer. In version 1 the owner does not sign in: a PM records the answer with `POST /pm/sprint/tasks/:id/owner-reply` (409 "That task was already answered" if it was decided; 404 "That task needs no verification" for a task without an owner). The PM gets a notice "The owner answered". The web app has no caller for this route (unverified how a PM reaches it today).

A check `PmSprintService.runNoReplyCheck` tells every PM about a task that waited more than 24 hours (`NO_REPLY_AFTER_HOURS`), once per task. No scheduler or command that calls it exists in the repo (unverified).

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

The PM also reads one trainee's sprint on the trainee profile: `GET /pm/sprint/users/:userId/summary`, `/history`, `/board`.

## Source

- Web: `apps/web/src/features/sprint/pages/DailySprintPage.tsx`, `PmDailySprintsPage.tsx`, `components/excel-sheet.tsx`, `meeting-banner.tsx`, `api.ts`
- API routes: `GET /sprint/task-owners`, `GET /sprint/board`, `POST /sprint/tasks`, `PATCH` and `DELETE /sprint/tasks/:id`, `POST /sprint/carry-forward`, `POST /sprint/submit`, `GET /sprint/summary`, `/history`, `/meeting` (`sprint/sprint.controller.ts`); `GET` and `POST /pm/sprint/weeks`, `GET /pm/sprint/weeks/:id/sheet`, `PUT /pm/sprint/cells`, `GET /pm/sprint/weeks/:id/export` (`pm-sheet.controller.ts`); `GET /pm/sprint/reports` (`pm-reports.controller.ts`); `POST /pm/sprint/tasks/:id/owner-reply` (`pm-sprint.controller.ts`); `GET /pm/sprint/users/:userId/...` (`pm-user-sprint.controller.ts`)
- Services: `sprint.service.ts`, `pm-sprint.service.ts`, `pm-sheet.service.ts`, `http/sprint-error.filter.ts`
- DB: `SprintTask`, `SprintSubmission`, `SprintWeek`, `DsSheetCell`, `XpEvent` (written through the XP ledger port), `Notification`
