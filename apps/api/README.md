# apps/api: NestJS backend

The only place for business rules: permissions, scores, deadlines, approvals, XP and snapshots
(SRS p.9). `apps/web` calls this API.

## Run

From the repository root (see [docs/setup.md](../../docs/setup.md) for first-time setup):

```bash
pnpm infra:up      # Postgres in Docker
pnpm dev           # web on :3000, api on :4000
```

Check it:

- http://localhost:4000/health/live → `{"status":"ok"}` (process is running)
- http://localhost:4000/health/ready → `{"status":"ok","checks":{"database":"up"}}`, or HTTP 503 if the database is down

## Environment

Copy `.env.example` to `.env`. The API refuses to start without `DATABASE_URL` and prints which
variable is missing.

| Variable | Used by | Notes |
|---|---|---|
| `DATABASE_URL` | the running API | On Neon: the **pooled** connection string |
| `DIRECT_URL` | Prisma CLI (migrations) | On Neon: the **direct** (non-pooled) connection string |
| `PORT` | HTTP server | default 4000 |
| `SENTRY_DSN` | error reports | empty or unset = off. Set it on Render only (see "Error reports (Sentry)") |
| `SENTRY_ENVIRONMENT` | error reports | the environment name shown in Sentry; default `NODE_ENV` |
| `SCHEDULED_JOBS` | background jobs | `off` starts none of the jobs below; anything else, or unset, leaves them on. Tests run with `off` |
| `ASSESSMENT_SWEEP_CRON` | background jobs | default `*/10 * * * *` (every 10 minutes) |
| `ARCHIVE_DEPARTED_CRON` | background jobs | default `5 0 * * *` (00:05 Asia/Dhaka) |
| `NIGHTLY_GROWTH_CRON` | background jobs | default `10 0 * * *` (00:10 Asia/Dhaka) |
| `RATE_LIMIT_CLEANUP_CRON` | background jobs | default `20 0 * * *` (00:20 Asia/Dhaka) |

### Background jobs

The API runs four jobs itself (`src/scheduler/`, `@nestjs/schedule`). No separate worker, cron service or script is needed.

| Job | Default time | What it does |
|---|---|---|
| Assessment deadline sweep | every 10 minutes | submits every skill assessment that is in progress and past its deadline (`ExpertiseSubmissionJob.sweep`) |
| Archive departed users | 00:05 Asia/Dhaka | archives the users past their departure date, signs them out and cancels their unused reset links (`archiveDepartedUsers`) |
| Nightly streak and badge check | 00:10 Asia/Dhaka | recalculates the streak of every active user (a new 5-day milestone adds its XP), re-checks their automatic badges, and on a Monday sends the engagement drop alerts to the PMs (`GrowthTriggersService.nightly`) |
| Auth rate-limit cleanup | 00:20 Asia/Dhaka | deletes the sign-in rate-limit counters (table `AuthRateLimitBucket`) whose window is over and logs how many rows it deleted (`AuthRateLimitStore.deleteExpired`) |

Each run logs its start, its result counts and any error (the error class and code only, never data from a row). A failed run does not
stop the next one, and a run that starts while the previous one is still going is skipped. The jobs are safe to run twice, so a second API
instance would only repeat the work; set `SCHEDULED_JOBS=off` on it. The sweep wakes the database every 10 minutes, so check the
database host's usage after turning it on. The ERP sync is not scheduled: the ERP client is not connected.

## Error reports (Sentry)

The API can report its unexpected errors to [Sentry](https://sentry.io). It is **off** unless `SENTRY_DSN` is set, and the DSN is never logged. With no DSN the SDK is not even started and nothing leaves the server. Code: `src/observability/`.

**What is sent.** Only an unexpected error: a 5xx answer, or an error that is not an HTTP error. A 4xx answer (a wrong password, a missing page, a rule that refused the request) is never sent. The event holds the error type, the first line of its message (at most 300 characters, with email addresses, user IDs such as `BS23001`, UUIDs, sign-in tokens and connection strings masked), the place in the code (file shortened to `apps/api/...` or `node_modules/...`, function, line), the time, the environment name, the SDK version, and the **route pattern** with the method, for example `GET /directory/users/:userId`.

**What is never sent.** The request body, cookies, headers, query string, the user, the real address (the pattern is sent instead; when no route matched, the text `(no route)`), breadcrumbs, extra data, local variables, the host name, traces, profiles, logs and metrics. `sendDefaultPii` is off, tracing and breadcrumbs are off, and every event is rebuilt from an allow-list of fields in `scrubEvent` before it leaves, so a field a later SDK version adds is not sent until someone adds it on purpose. A mistake in one layer does not leak: `error-reporting.privacy.spec.ts` runs the real SDK with a transport that keeps the event in memory and fails if any made-up email, ID, token, cookie, body field, IP address or query value is in the bytes.

**What it does not cover.** Only errors that reach the HTTP layer are reported. A crash of the process and a failed background job are not (they stay in the logs). Free text inside an error message is masked for the shapes above and cut to its first line, which is not a guarantee: keep personal data out of exception messages.

**How to turn it on.** In the Render dashboard, set `SENTRY_DSN` (the project's DSN from Sentry) and, if wanted, `SENTRY_ENVIRONMENT` (default: `NODE_ENV`), then redeploy. At start the log says `error reports: on (Sentry)` or `error reports: off (SENTRY_DSN is not set)`. To turn it off, remove `SENTRY_DSN`. Do not put a DSN in a `.env` file or in the repository.

**Why `@sentry/node` and not `@sentry/nestjs`.** The Nest package of the 11.x line supports Nest 12, but every 11.x `@sentry/node` depends on a Sentry CLI package under the Functional Source License, which the licence check (`pnpm run licenses`) refuses. The Nest package of the 10.x line does not support Nest 12 (its peer range stops at Nest 11). So the API uses `@sentry/node` 10.60.0, pinned, with its own global exception filter (`ErrorReportingFilter`). The sprint and growth controllers have exception filters of their own that answer before the global one, so those filters call `reportUnexpectedError` too.

## Database (Prisma 7)

- Schema: one schema split into per-module files in [`prisma/schema/`](prisma/schema/README.md)
- Migrations: `prisma/migrations/` (one shared history)
- Client: generated into `src/generated/prisma` (git-ignored). Regenerated automatically by
  `pnpm dev`, `pnpm build` and `pnpm test`. Run it manually with `pnpm db:generate`.
- In code, inject `PrismaService` (global module) in your service:

```ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}
}
```

Root commands: `pnpm db:validate`, `pnpm db:migrate --name <change>`, `pnpm db:status`,
`pnpm db:studio`. Never run migrations against staging or production from your laptop.

### Known messages you can ignore

- During `pnpm install`, Prisma 7.10.1 may print *"Prisma only supports Node.js versions 20.19+,
  22.12+, 24.0+"*. On Node 26 this is only a warning (the install continues), and Prisma's
  package requirement is `>=24.0`. Do not downgrade Node because of it.

### Prisma version

Pinned to **7.10.1** (latest stable). npm's `latest` tag currently points to an 8.0 release
candidate, so **never run `pnpm add prisma` without a version.** Prisma upgrades are done by a maintainer
in a separate PR.

## Code layout

```
src/
  main.ts                 HTTP entry point
  app.module.ts           root module (config, prisma, health, then your module)
  config/                 environment validation
  prisma/                 PrismaService (shared DB client)
  scheduler/              the background jobs (deadline sweep, departed user archive, nightly streak and badge check)
  health/                 /health/live and /health/ready
  modules/<module>/       your module: controller, service, DTOs
  generated/              Prisma client (generated, not committed)
test/
  unit/                   unit tests (Vitest): the same path as the file under src/, e.g. test/unit/modules/<module>/x.service.spec.ts
  e2e/                    tests that need the local database, named *.e2e-spec.ts (see docs/setup.md)
  support/                fakes, fixtures and helpers of the tests (support/modules/<module>/..., support/fixtures/latency)
```

Imports between our own files end in `.js` (ESM): `import { X } from './x.js';`

## Tests

```bash
pnpm --filter api test        # unit tests (Vitest), apps/api/test/unit
pnpm --filter api test:watch
pnpm --filter api test:e2e    # tests that need the local database, apps/api/test/e2e (docs/setup.md, "Running the e2e tests")
```
