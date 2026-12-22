# PM: watch, retry and cancel AI tasks

**User story:** As a PM, I want to see which AI tasks are waiting, running or failed, and to retry or cancel them, so that I know when my Claude agent is not running and I can fix a stuck or failed task without asking a developer.

```mermaid
sequenceDiagram
    actor PM
    participant D as Web /pm (PmDashboardPage, AiTasksCard)
    participant W as Web /pm/ai-tasks (AiTasksPage)
    participant A as API /pm/ai-tasks (JwtAuthGuard, RolesGuard Roles PM)
    participant S as AiTaskPmService and AiTaskService
    participant DB as DB (AiTask, AiTaskEvent, Notification)

    PM->>D: Open the dashboard
    D->>A: GET /pm/ai-tasks/summary (Cache-Control no-store)
    alt 401 or 403
        A-->>D: 401 (session) or 403 (not a PM), card shows the error text
    else OK
        S->>DB: Count QUEUED, CLAIMED with expired lease, CLAIMED with live lease, FAILED
        A-->>D: waiting (queued plus expired lease), inProgress, failed
    end
    PM->>D: Open AI tasks
    D->>W: Link to /pm/ai-tasks

    W->>A: GET /pm/ai-tasks?group=open (or finished)
    alt Unknown status or group, both given, or limit not a number
        A-->>W: 400 "Unknown status." or "Unknown group." or "Give a status or a group, not both." or "limit must be a number."
    else OK
        S->>DB: Open: failed first, then queued, then claimed. Finished: done and cancelled by last update. At most 50 rows
        A-->>W: Rows with label, state, attempts, lastError, claimedBy, leaseExpired, waitingLong, requeueable
        W-->>PM: Table. Hint "Your Claude agent is not running." under a task that waited more than 10 minutes
    end

    PM->>W: Retry a FAILED or CANCELLED task
    W->>A: POST /pm/ai-tasks/:id/requeue
    alt Task not in this workspace
        A-->>W: 404 "Task not found."
    else Not failed or cancelled
        A-->>W: 409 "Only a failed or cancelled task can be put back in the queue."
    else Kind has no handler any more
        A-->>W: 409 "This kind of task is no longer used."
    else The target already has another open task
        A-->>W: 409 "The target already has an open task."
    else OK
        S->>DB: Status QUEUED, attempts 0, lastError cleared, claim cleared, event REQUEUED
        A-->>W: id and status
        W-->>PM: Toast "The task is back in the queue."
    end

    PM->>W: Cancel a QUEUED or CLAIMED task, confirm in the dialog
    W->>A: POST /pm/ai-tasks/:id/cancel
    alt Not found
        A-->>W: 404
    else Already done, failed or cancelled
        A-->>W: 409 "Only a queued or claimed task can be cancelled."
    else OK
        S->>DB: Status CANCELLED, event CANCELLED, handler onCancel effects
        A-->>W: id and status
        W-->>PM: Toast "The task was cancelled."
    end
```

## What the page shows for each state

```mermaid
flowchart TD
    T[AiTask row] --> ST{status}
    ST -->|QUEUED| Q[Badge Waiting; Cancel button]
    ST -->|CLAIMED, lease under 30 minutes| P[Badge In progress; Cancel button]
    ST -->|CLAIMED, lease over 30 minutes| X[Badge Waiting again; Cancel button]
    ST -->|FAILED| F[Badge Failed, last error shown; Retry button]
    ST -->|CANCELLED| C[Badge Cancelled; Retry button, in the Finished tab]
    ST -->|DONE| DN[Badge Done, in the Finished tab]
    Q --> LONG{Waited more than 10 minutes?}
    LONG -->|yes| H[Hint: Your Claude agent is not running.]
    F --> RT[Retry: back to QUEUED with 0 tries]
    RT --> AG[Agent claims it, see 21-agent-loop-lease-and-silent-task.md]
```

## Course draft tasks

Cancelling a `COURSE_OUTLINE` or `COURSE_LESSON` task while the course is still being written deletes the draft and its lessons for good (the dialog says so, `cancelWarning`). See `10-course-generation.md`.

## Where the PM hears about a failure

When a task becomes FAILED, every PM of the workspace gets a bell notice titled "AI task failed" with the link `/pm/ai-tasks` (see `18-notifications.md`). The label of the task may name a trainee, so it is shown to PMs only and never sent to the agent.

## Source

- Web: `apps/web/src/features/ai-tasks/components/ai-tasks-page.tsx` (tabs Open and Finished, Retry, Cancel dialog, "How to run your Claude agent" steps), `ai-tasks-card.tsx` (dashboard card, link to `/pm/ai-tasks`), `task-state.ts`, `api.ts`; `apps/web/src/app/pm/ai-tasks/page.tsx`; `apps/web/src/features/dashboard/pages/PmDashboardPage.tsx`
- API: `apps/api/src/modules/ai-tasks/ai-task-pm.controller.ts` (`GET /pm/ai-tasks/summary`, `GET /pm/ai-tasks`, `POST /pm/ai-tasks/:id/requeue`, `POST /pm/ai-tasks/:id/cancel`), `ai-task-pm.service.ts`, `ai-task.service.ts` (`requeue`, `cancel`, `tellPmsFailed`), `pm-labels.ts`
