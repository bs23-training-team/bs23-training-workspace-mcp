# ADR-0004: The caller is known only from the signed-in session

- **Status:** Accepted (E11)
- **Date:** Recorded 2026-12-28; rule of the identity module (E01) kept by the pilot
- **Related:** SRS FR-AUTH-001 to FR-AUTH-003, FR-AUTH-012, FR-AUTH-013; stories AUTH-01 to AUTH-04, AUTH-14; `docs/architecture.md` §3.3 rule 7

## Context

Any client can set any request header, so a header such as `x-actor` or `x-workspace-id` cannot be trusted to say who the caller is or which workspace they belong to.

## Decision

- Identity comes only from `req.user`, set by `JwtAuthGuard` from HttpOnly cookies. Headers such as `x-actor` or `x-workspace-id` are never read.
- The access token lasts 15 minutes; a session lasts 7 days, or 30 days with "remember me". Refresh tokens rotate, and reuse of an old one after a 30-second grace ends the session.
- Each route names its roles (`PM`, `USER`) with `@Roles` and works only inside the caller's workspace.
- Passwords are scrypt hashes, 8 to 128 characters. The API refuses to start with a JWT secret shorter than 32 characters.

## Alternatives considered

- **Tokens in local storage:** readable by any script on the page.
- **Headers set by the web app:** trivially forged.

## Consequences

- A role name typo is not caught by the type checker (`req.user.role` is a string), so reviews compare every role literal with `AuthRole`.
- Archived and departed users lose access on their next request.
