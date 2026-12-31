# ADR-0005: One NestJS API split into modules that own their tables

- **Status:** Accepted (E11)
- **Date:** Recorded 2026-12-28; structure of the main project kept by the pilot
- **Related:** `docs/architecture.md`, `apps/api/src/modules/*/README.md`

## Context

Eleven people worked on one codebase, each owning a module. A single API process is the cheapest thing to host.

## Decision

- `apps/api` is one NestJS app; each feature is a module under `src/modules/<module>`, and business rules live only in the API, never in `apps/web`.
- A module owns its tables. Other modules may read them, but write only through that module's exported service.
- A module may also export a plain function that takes a transaction client, so a write can share a caller's transaction (for example when two modules import each other and a service cannot be injected). The owner module keeps the code and its tests. The first one is `directory/user-archive-write.ts`, see [ADR-0018](0018-monthly-user-upload.md).
- Controllers do not touch Prisma; services do.

## Alternatives considered

- **Microservices:** far more hosting and operations work for a pilot on free plans.
- **No module rules:** fast at first, but every change risks another person's module.

## Consequences

- One deploy, one database, one process to watch.
- Thirty cross-module writes still break the ownership rule; they are listed as known debt in the readiness checklist.
- Known cross-module writes are listed in `docs/repo-structure.md` ("Known structure exceptions"). Two are next to each other for the user upload (identity): it writes directory's `Membership` rows (the teams of an uploaded user, as Add user does), and, since ADR-0018, it archives users by calling directory's `archiveUserInTransaction`, which writes the archive date and a `FeedbackVersion` history row inside the upload's transaction.
