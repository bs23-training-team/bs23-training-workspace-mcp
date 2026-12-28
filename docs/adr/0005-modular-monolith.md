# ADR-0005: One NestJS API split into modules that own their tables

- **Status:** Accepted (E11)
- **Date:** Recorded 2026-12-28; structure of the main project kept by the pilot
- **Related:** `docs/architecture.md`, `apps/api/src/modules/*/README.md`

## Context

Eleven people worked on one codebase, each owning a module. A single API process is the cheapest thing to host.

## Decision

- `apps/api` is one NestJS app; each feature is a module under `src/modules/<module>`, and business rules live only in the API, never in `apps/web`.
- A module owns its tables. Other modules may read them, but write only through that module's exported service.
- Controllers do not touch Prisma; services do.

## Alternatives considered

- **Microservices:** far more hosting and operations work for a pilot on free plans.
- **No module rules:** fast at first, but every change risks another person's module.

## Consequences

- One deploy, one database, one process to watch.
- Thirty cross-module writes still break the ownership rule; they are listed as known debt in the readiness checklist.
