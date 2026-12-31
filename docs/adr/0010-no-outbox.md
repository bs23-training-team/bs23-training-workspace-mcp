# ADR-0010: No outbox; notices are written in the same transaction as the event

- **Status:** Accepted (E11)
- **Date:** 2026-12-26 (PR #68 and PR #69)
- **Related:** SRS FR-NOT-001 to FR-NOT-003, FR-ATT-001, FR-ASM-013, FR-RPT-007; stories NTF-05, NTF-06

## Context

The main project wrote `OutboxEvent` rows that nothing ever read. Some notices (leave and retake decisions) were never sent at all.

## Decision

- In-app notices are written in the same database transaction as the event that causes them, so a notice exists exactly when the event does.
- PR #68 added the missing leave and retake notices and removed the notice types nothing sent (Appeal, Retake request, Course request decided, DS meeting scheduled) and the Appeal model.
- PR #69 dropped the `OutboxEvent` table and the outbox module.

## Alternatives considered

- **Keep the outbox and add a reader:** a worker and retry logic for no current consumer.

## Consequences

- Simple and testable: one transaction, no lost or duplicate notice.
- If an external consumer (for example email for every notice) is ever needed, an outbox may come back.
