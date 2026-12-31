# ADR-0001: AI work is done by each PM's own MCP client, and the server holds no LLM key

- **Status:** Accepted (E11)
- **Date:** Recorded 2026-12-28; decided when the pilot was copied from the main project at v1.2.0
- **Related:** SRS FR-MCP-011, IF-004; stories AIQ-01 to AIQ-10; [ADR-0002](0002-stateless-mcp-endpoint-with-leased-tasks.md), [ADR-0003](0003-per-pm-mcp-tokens.md)

## Context

The main project called OpenRouter from the API with a server-side key. That needs a paid key on the server, sends trainee data to a provider from the server, and puts AI cost and quality outside the PM's control. The pilot was started to test another way: let an agent such as Claude do the AI work for the PM.

## Decision

- The API never calls an LLM provider and stores no LLM key. Every AI step (question set, grading, course suggestions, course outline, lessons, course final questions, progress questions, progress report) becomes a task in the `AiTask` table.
- Each PM connects their own MCP client (for example Claude) with their own token. The agent lists, claims and answers the tasks of that PM's workspace through `POST /mcp`.
- The API validates every result against the rules of its task kind before anything reaches a trainee.

## Alternatives considered

- **Keep the server-side OpenRouter call:** simplest for users, but keeps a server key, server-side data sharing and provider cost.
- **A background worker with its own LLM key:** the same key and cost problem, plus another service to run.

## Consequences

- No AI key or AI cost on the server; the PM's own agent and plan pay for the work.
- If no agent is connected, tasks wait as `QUEUED` and the screens show a preparing state; the PM AI tasks page warns when no agent has answered for 10 minutes.
- AI output can be wrong, so server-side validation and PM review steps (for example the course final confirm) are part of every flow.
