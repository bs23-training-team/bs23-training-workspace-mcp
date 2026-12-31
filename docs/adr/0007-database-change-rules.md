# ADR-0007: Database changes are additive, one migration per PR, with a snapshot before merge

- **Status:** Accepted (E11)
- **Date:** Recorded 2026-12-28
- **Related:** NFR-REL-002; `scripts/check-migrations.sh` (required CI check "Migration guard"); `CONTRIBUTING.md`

## Context

Migrations run against production in the Render build. Neon's free plan keeps one snapshot and 6 hours of history, so a bad migration has little room for recovery.

## Decision

- Each PR holds at most one new migration folder. An applied migration is never edited.
- Changes are additive unless E11 agreed a drop plan beforehand. No `ON DELETE CASCADE`.
- Before a migration PR is merged, E11 takes a Neon snapshot (the only one the plan keeps, so the previous one is deleted first) or relies on the 6-hour history for small changes.
- Every local Prisma or database command names an explicit localhost URL. Nothing is seeded on Neon. Production data checks run by E11, after a dry run.

## Alternatives considered

- **Free-form migrations:** fast, but nothing stops a destructive change.
- **Reviewing SQL by eye only:** the guard script catches the common mistakes in CI.

## Consequences

- Dropping old tables takes a planned PR (as in #67 and #69).
- Recovery from a bad migration is a snapshot restore.
