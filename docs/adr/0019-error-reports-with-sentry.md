# ADR-0019: Unexpected API errors are reported to Sentry, with an allow-list of fields and no personal data

- **Status:** Accepted (E11)
- **Date:** 2026-12-31 (PR #79)
- **Related:** SRS NFR-OBS-001; [ADR-0006](0006-hosting-on-free-plans.md) (hosting; its list of open items names error tracking), [ADR-0015](0015-dependency-license-allowlist.md) (the licence check that decided the package), [ADR-0008](0008-background-jobs-inside-the-api.md) (background jobs run inside the API); [`apps/api/README.md`](../../apps/api/README.md) ("Error reports (Sentry)")

## Context

The hosted pilot holds real staff data. Until now an unexpected error in the API was only a line in the Render log, and nobody was told (the PRD listed "errors in production go unnoticed" as a risk).

An error tracker helps, but an error report can carry personal data: the request body, cookies, headers, the query string, the signed-in user, the real address (which holds user IDs) and the text of the error. A report that leaves the server must hold none of it.

The API runs on Nest 12, and every production dependency must pass the licence check ([ADR-0015](0015-dependency-license-allowlist.md)).

## Decision

1. **Sentry, for unexpected errors only.** An error is reported when it has no HTTP status or a status of 500 or more. A 4xx answer (a wrong password, a missing page, a rule that refused the request) is never reported.
2. **Off unless `SENTRY_DSN` is set.** With no DSN the SDK is not started and nothing leaves the server. The DSN is never logged and is set on Render only. `SENTRY_ENVIRONMENT` names the environment and defaults to `NODE_ENV`.
3. **`@sentry/node` 10.60.0, pinned, with the API's own global exception filter** (`ErrorReportingFilter`). The filter reports and then lets Nest answer as before. The sprint and growth controllers have exception filters of their own that answer first, so those two call the same report function.
4. **No default integrations, no extras.** The SDK starts with `defaultIntegrations` off and only the linked-errors integration. Breadcrumbs, tracing, profiles, logs, metrics, local variables, the host name and client reports are off, and `sendDefaultPii` is off.
5. **Every event is rebuilt from an allow-list before it leaves** (`scrubEvent`): the error type, the first line of the message (at most 300 characters), the place in the code with a shortened file path, the level, the time, the SDK name and version, the environment and release, and the **route pattern** with the method (`GET /directory/users/:userId`, not the real address; `(no route)` when none matched). A field that a later SDK version adds is not sent until someone adds it to the list on purpose.
6. **The first line of the message is masked** for connection strings, URLs with a login, Bearer tokens, JWTs, email addresses, UUIDs, user IDs (`BS` or `PM` and digits) and any token of 32 characters or more.
7. **A test runs the real SDK** with a transport that keeps the event in memory and fails if a made-up email, user ID, token, cookie, body field, IP address or query value is in the bytes (`error-reporting.privacy.spec.ts`). It fails when the scrubbing is switched off.

## Alternatives considered

- **`@sentry/nestjs`:** the usual choice for a Nest API. The 11.x line supports Nest 12, but every 11.x `@sentry/node` depends on a Sentry CLI package under the Functional Source License, which the licence check (`pnpm run licenses`) refuses. The 10.x line does not support Nest 12: its peer range stops at Nest 11. The licence check was not loosened for one package.
- **`@sentry/node` 11.x:** the same Sentry CLI dependency, so the same refusal.
- **The default SDK setup, with a filter for personal data afterwards:** the default integrations add request data, breadcrumbs and local variables, and a deny-list misses what it does not name. The allow-list sends nothing that was not chosen.
- **Logs only:** what the pilot had before; nobody is told when an error happens.
- **Report every error, including 4xx:** a wrong password or a missing page is not a fault of the API, and it would bury the faults that are.

## Consequences

- The privacy page lists Sentry and says what a report holds. Turning it on needs `SENTRY_DSN` on Render and a redeploy; removing the DSN turns it off.
- Only errors that reach the HTTP layer are reported. A crash of the process and a failed background job ([ADR-0008](0008-background-jobs-inside-the-api.md)) are not; they stay in the logs.
- The text of an error message is masked for the shapes above and cut to its first line. That is not a guarantee: free text can still hold personal data, so exception messages must not carry any.
- `@sentry/node` stays pinned to 10.60.0. Moving to 11.x or to `@sentry/nestjs` needs the Sentry CLI licence question settled first, and the privacy test passing again.
- Alerting on the reports is not set up (an open item in the PRD and SRS).
