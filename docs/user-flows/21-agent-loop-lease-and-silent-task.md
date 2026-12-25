# Claude agent loop over MCP: list, claim, read, save, lease and silent task

**User story:** As a PM, I want my Claude agent to pick up the AI tasks the app queues (question sets, grading, courses, reports), do the work and save the result, so that I do not write these things by hand, and so that a task never stays stuck if the agent stops or fails.

## Happy path and rejected saves

```mermaid
sequenceDiagram
    actor PM
    participant C as Claude agent (MCP client, PM token)
    participant G as POST /mcp (McpHostGuard, McpTokenGuard)
    participant T as MCP tools (mcp.server.ts)
    participant S as AiTaskService
    participant H as Handler of the task kind
    participant D as DB (AiTask, AiTaskEvent)
    participant N as Notifications

    PM->>C: Ask the agent to work on the queue
    C->>G: tools/call list_ai_tasks (status QUEUED by default, limit up to 50)
    alt Host not in MCP_ALLOWED_HOSTS
        G-->>C: 403 "This host is not allowed."
    else Missing, unknown, revoked or expired token
        G-->>C: 401 "A valid MCP token is required."
    else More than 120 requests a minute with this token
        G-->>C: 429 "Too many MCP requests. Slow down."
    else Allowed
        G->>T: A new stateless MCP server per request, identity from the token only
        T->>S: list(actor, filters)
        S->>D: Read tasks of the PM's workspace (QUEUED, plus CLAIMED whose lease ran out)
        T-->>C: tasks with id, kind, status, attempts, claimedByMe, summary
    end

    C->>T: claim_ai_task (taskId)
    T->>S: claim
    S->>D: One conditional UPDATE: QUEUED, or CLAIMED with claimedAt older than 30 minutes
    alt Unknown id (or another workspace)
        T-->>C: isError not_found
    else No handler for the kind
        T-->>C: isError unsupported_kind
    else Someone holds a live claim
        T-->>C: isError already_claimed
    else Done, failed or cancelled
        T-->>C: isError not_claimable
    else Won
        S->>D: Event CLAIMED (or RECLAIMED when the old lease ran out)
        T-->>C: taskId, status, claimedAt, leaseExpiresAt
    end

    C->>T: get_task_context (taskId, optional batch)
    T->>S: readContext
    alt No live claim by this PM
        T-->>C: isError not_claimed_by_you (claim again)
    else Handler says the target is gone (fatal)
        S->>D: Task FAILED at once
        T-->>C: isError with the code and taskFailed true
    else OK
        S->>H: getContext
        S->>D: Event CONTEXT_READ
        T-->>C: instructions, limits and the data to work from
    end

    C->>T: save_task_result (taskId, result, optional batch)
    T->>S: saveResult
    alt Task already DONE
        T-->>C: isError already_completed
    else Result accepted
        S->>H: save (same transaction as the DONE update)
        S->>D: Task DONE, event SAVED
        T-->>C: taskId, status DONE and the handler output (it can queue the next task)
        Note over C: Tool text says: call list_ai_tasks again and keep going until no task is queued
    else Result rejected (validation_failed, target_not_ready and so on)
        S->>D: Rollback of the handler writes, then attempts plus 1, lastError kept, event REJECTED
        T-->>C: isError with code and message, task stays CLAIMED (fix it and save again)
    else Third rejected save, or a fatal rejection
        S->>D: Task FAILED, event FAILED, handler onFail
        S->>N: Notice "AI task failed" to every PM of the workspace, link /pm/ai-tasks
        T-->>C: isError with taskFailed true
    end
```

## Batched results (question sets of more than 10 questions and similar)

```mermaid
flowchart TD
    A[get_task_context returns totalBatches] --> B[Agent writes batch 1]
    B --> C[save_task_result with batch 1]
    C --> D{Handler stage accepts the part?}
    D -->|yes| E[Claim renewed: claimedAt now, attempts back to 0, event SAVED staged]
    E --> F{More batches?}
    F -->|yes| G[get_task_context with the next batch, then save it] --> D
    F -->|no| H[Last part: task DONE, handler save]
    D -->|no, rejected| I[Attempt counted, task stays CLAIMED]
    I --> J{3 rejected saves in a row?}
    J -->|no| B
    J -->|yes| K[FAILED, PMs notified]
    C -.->|invalid_batch, batch_required, batches_missing| L[isError code from the handler]
```

## Lease and silent task

```mermaid
stateDiagram-v2
    [*] --> QUEUED: App creates the task
    QUEUED --> CLAIMED: claim_ai_task
    CLAIMED --> CLAIMED: Part saved (lease renewed) or rejected save (attempt counted)
    CLAIMED --> CLAIMED: Lease older than 30 minutes, another claim_ai_task reclaims it (event RECLAIMED)
    CLAIMED --> DONE: save_task_result accepted
    CLAIMED --> FAILED: 3rd rejected save, or fatal rejection
    QUEUED --> CANCELLED: PM cancels
    CLAIMED --> CANCELLED: PM cancels
    FAILED --> QUEUED: PM retries (attempts back to 0)
    CANCELLED --> QUEUED: PM retries
    DONE --> [*]
```

```mermaid
flowchart TD
    Q[Task created: QUEUED] --> W{QUEUED and not claimed for 10 minutes?}
    W -->|no| OK[Normal: the agent picks it up]
    W -->|yes| SIL[waitingLong is true on the AI tasks page]
    SIL --> TXT[Web text: Your Claude agent is not running.]
    TXT --> FIX[PM starts the agent or creates a token, see 20-mcp-token-create-and-revoke.md]
    FIX --> OK
    Q --> CL[Claimed, then the agent goes quiet]
    CL --> LS{Lease older than 30 minutes?}
    LS -->|no| KEEP[Stays CLAIMED and shows In progress]
    LS -->|yes| EXP[leaseExpired: shown as Waiting, counted in waiting, any agent can reclaim it]
    CL --> DR[Course draft cards use isAgentSilent: QUEUED or CLAIMED with no update for 10 minutes shows the same hint]
    SIL -.-> NOTE[unverified: nothing in the code fails a silent task by itself; it waits until an agent claims it or the PM cancels it]
```

The 10-minute rule (`AGENT_WAIT_MS`) only changes what the PM sees. The task state does not change. On the AI tasks page only a QUEUED task gets the hint (`waitingLong`). A course being written uses `isAgentSilent`, which also covers a CLAIMED task with no update for 10 minutes. See `22-pm-ai-tasks-page.md` for the PM side.

## Tools and error codes

| Tool | Needs | Errors (isError with code and message) |
| --- | --- | --- |
| `list_ai_tasks` | Valid token | `unauthorized` |
| `claim_ai_task` | Valid token | `not_found`, `unsupported_kind`, `already_claimed`, `not_claimable` |
| `get_task_context` | Live claim by the same PM | `not_found`, `already_completed`, `not_claimed_by_you`, `unsupported_kind`, handler codes (for example batch errors, `target_not_ready`) |
| `save_task_result` | Live claim by the same PM | the same, plus `validation_failed` and other handler codes |

If a task ever has a kind with no registered handler, `claim_ai_task` answers `unsupported_kind` and a PM retry answers 409 "This kind of task is no longer used." The old kind `LESSON_QUIZ`, which was the only one without a handler, was dropped from the schema by the migration `drop_unused_schema`.

An unexpected server error is logged on the server and the agent only gets `internal_error` ("Server error. Try again later."). A `GET` or `DELETE` on `/mcp` answers 405 "Method not allowed. Use POST."

## Source

- API: `apps/api/src/modules/mcp/mcp.controller.ts` (`POST /mcp`, other methods 405), `mcp-host.guard.ts`, `mcp-hosts.ts`, `mcp-token.guard.ts` (401, 429, 120 a minute per token), `mcp.server.ts` (four tools, `KEEP_GOING_TEXT`, `guardTool`)
- API: `apps/api/src/modules/ai-tasks/ai-task.service.ts` (`claim`, `readContext`, `saveResult`, `reject`, `complete`, `cancel`, `requeue`, `AI_TASK_LEASE_MS`, `AGENT_WAIT_MS`, `AI_TASK_MAX_ATTEMPTS`, `tellPmsFailed`), `ai-task.types.ts`, `ai-task-handler.registry.ts`
- API: `apps/api/src/modules/mcp-tokens/mcp-tokens.service.ts` (`authenticate`)
- Web: `apps/web/src/features/ai-tasks/task-state.ts` (waiting and silent wording)
