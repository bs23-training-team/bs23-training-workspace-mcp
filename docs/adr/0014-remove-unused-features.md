# ADR-0014: Unused features and code are removed, and knip blocks new dead code

- **Status:** Accepted (E11)
- **Date:** 2026-12-25 to 2026-12-26 (PRs #66 to #69)
- **Related:** Required CI check "Dead code (knip)"; readiness checklist dead-code row

## Context

The pilot inherited many routes, tables and screens that nothing used, which confused readers and reviewers.

## Decision

- Removed among others: 14 unused routes and the sprint task owner and its verification (#66, #67); the Appeal feature and unsent notice types (#68); the daily meeting banner, dashboard exam counts, the outbox and dead tables (#69, which dropped 8 tables, 5 columns and 7 enums).
- knip runs in CI in normal and `--production` mode as a required check, so code used only by tests or by nothing fails the build.
- The ERP and Microsoft Teams placeholders stay, because they are planned integrations.

## Alternatives considered

- **Leave unused code in place:** no work now, but every review keeps tripping over it.

## Consequences

- A smaller codebase and schema (72 models and 45 enums after #70).
- Bringing a removed feature back means building it again from git history.
