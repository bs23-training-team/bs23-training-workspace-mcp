# ADR-0002: A stateless MCP endpoint hands out tasks with a 30-minute lease and 3 attempts

- **Status:** Accepted (E11)
- **Date:** Recorded 2026-12-28; decided with the MCP endpoint (early pilot)
- **Related:** SRS FR-MCP-003 to FR-MCP-010; stories AIQ-04 to AIQ-10

## Context

Agents connect over the network, can stop halfway, and may run more than once at the same time. The API runs as one free Render instance that can restart at any time, so it cannot keep per-connection state.

## Decision

- `POST /mcp` is a stateless Streamable HTTP endpoint with four tools: `list_ai_tasks`, `claim_ai_task`, `get_task_context`, `save_task_result`. `GET` and `DELETE` answer 405.
- The caller is known only from the bearer token, never from tool input. The request host is checked first (403), the token second (401), and each token may make 120 requests a minute.
- `list_ai_tasks` returns at most 50 open tasks. A claim gives a 30-minute lease; an expired lease can be claimed again.
- A result that fails validation is refused with a reason; after 3 attempts the task is `FAILED` and the PM can requeue it. Only one open task exists per workspace, kind and target.
- A task is shown as waiting on the agent when no agent has answered for 10 minutes. No job times tasks out.

## Alternatives considered

- **Stateful MCP sessions:** lost on every restart of the free instance.
- **Push tasks to the agent (webhook):** the agent runs on the PM's machine and has no public address.

## Consequences

- Restarts and crashed agents never lose work: the lease simply runs out.
- Two agents cannot finish the same task twice.
- A task can wait for a long time when no agent runs; that is visible, not hidden.
