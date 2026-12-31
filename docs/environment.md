# Environment variables

Every environment variable the code reads, where it is read, whether the API stops at start without it, and whether it is a secret. The examples to copy are [apps/api/.env.example](../apps/api/.env.example) and [apps/web/.env.example](../apps/web/.env.example); this page is the complete list.

- **Real values live only in the host's settings** (Render for the API, Vercel for the web app, Neon, Brevo, Supabase and Sentry for their own keys). This repository holds no real value and no file with one: `.env`, `.env.local` and the like are ignored by git. Never paste a real value into an issue, a pull request, a chat or a log.
- **Locally**, the API reads `apps/api/.env` (made from the example by `pnpm setup:local`) and the web app reads `apps/web/.env.local`. On a server there is no file: the host's settings are the environment.
- A variable that is **commented out** in the example is not needed locally. "Required" below means the code stops the API at start (or the command at run) without it, and in which `NODE_ENV`. A variable that is only "read when first needed" never stops the start.
- "Secret" means the value must never be committed, logged or shown. A variable marked "No" may still be private to your computer or your site, but a leak of it gives nobody access.
- File and line numbers are where the variable is read, at the commit of this page. They drift; search for the variable name if a line has moved.

## API (`apps/api`)

### Needed locally, and on a server

| Variable | What it does | Where set | Required | Default | Secret | Read in |
| --- | --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | `production` turns on the production guards: no console mail, no dummy ERP client, no local lesson storage, no reset tokens in answers, Secure cookies, an https `WEB_APP_URL`. Unset means development behaviour. | Render: `production`. Local: leave unset. | Yes when `DATABASE_URL` is not on this computer (any `NODE_ENV`): the API stops at start. Otherwise no. | unset (development) | No | `src/config/env.validation.ts:21`, `src/modules/identity/jwt-config.ts:35`, `src/modules/identity/mail-config.ts:40`, `src/modules/attendance/erp/erp.module.ts:13` |
| `PORT` | The port the API listens on. | Local `.env`. The host may set it. | No | `4000` | No | `src/main.ts:14` |
| `DATABASE_URL` | Connection string of the database the running API uses (the pooled one on Neon). | Local `.env`; Render | Yes, in every `NODE_ENV`: the API stops at start without it. | none | Yes | `src/config/env.validation.ts:5`, `src/prisma/prisma.service.ts:20` |
| `DIRECT_URL` | Connection string the Prisma CLI uses for migrations and the seed (the direct, not pooled, one on Neon). The running API does not read it. | Local `.env`; the shell or CI that runs migrations | No: when unset the CLI uses `DATABASE_URL`. | `DATABASE_URL` | Yes | `prisma.config.ts:18`, `prisma/seed/seed.ts:26`, `src/modules/identity/cli/provision-initial-pm.ts:75` |
| `WEB_ORIGIN` | Web origin(s) the browser may call the API from (CORS), comma separated, exact scheme, host and port. `*` and a wrong shape stop the API at start. | Local `.env`; Render | No | `http://localhost:3000` | No | `src/main.ts:12`, `src/config/cors.ts:5` |
| `WEB_APP_URL` | The web app's address, used for the links in sign-in and password-reset emails. | Local `.env`; Render | Yes when `NODE_ENV=production` (and it must be https there); elsewhere a missing value only warns and `http://localhost:3000` is used. | `http://localhost:3000` outside production | No | `src/modules/identity/jwt-config.ts:64`, `src/modules/identity/identity-env.ts:32` |
| `JWT_ACCESS_SECRET` | Signs the access token. Must differ from `JWT_REFRESH_SECRET`. | Local `.env` (`pnpm setup:local` makes it); Render | Yes, in every `NODE_ENV`. At least 32 characters: shorter stops the API in production and only warns elsewhere. | none | Yes | `src/modules/identity/jwt-config.ts:39`, `src/modules/identity/identity.service.ts:178` |
| `JWT_REFRESH_SECRET` | Signs the refresh token. | Local `.env` (`pnpm setup:local` makes it); Render | Same as `JWT_ACCESS_SECRET`. | none | Yes | `src/modules/identity/jwt-config.ts:40`, `src/modules/identity/identity.service.ts:194` |
| `MAIL_PROVIDER` | How account and password emails are sent: `console` (prints a one-line notice, sends nothing), `disabled` (sends nothing) or `brevo` (real mail). Any other value stops the API. | Local `.env`; Render | Yes when `NODE_ENV=production` (and `console` is refused there). Elsewhere optional. | `console` outside production; unset is refused in production | No | `src/modules/identity/mail-config.ts:41`, `src/modules/identity/mail.service.ts:162` |
| `LESSON_STORAGE` | `local` stores lesson files on this computer's disk (`apps/api/.local-storage`). Anything else, or unset, means Supabase. | `pnpm setup:local` adds `LESSON_STORAGE=local` to `.env`. Never on Render. | No. `local` stops the API in production. Without `local`, the Supabase variables below are required. | unset (Supabase) | No | `src/modules/course/supabase-storage.service.ts:77` |

### Deployed server only

| Variable | What it does | Where set | Required | Default | Secret | Read in |
| --- | --- | --- | --- | --- | --- | --- |
| `BREVO_API_KEY` | API key for sending mail through Brevo. | Render | Yes when `MAIL_PROVIDER=brevo` (any `NODE_ENV`). | none | Yes | `src/modules/identity/mail-config.ts:69`, `src/modules/identity/mail.service.ts:167` |
| `MAIL_FROM` | Sender address of the mails; it must be verified in Brevo. | Render | Yes when `MAIL_PROVIDER=brevo`; a value that is not an email address stops the API. | none | No | `src/modules/identity/mail-config.ts:72`, `src/modules/identity/mail.service.ts:168` |
| `SUPABASE_URL` | Address of the Supabase project that stores lesson files. | Render | Yes unless `LESSON_STORAGE=local` (any `NODE_ENV`): the API stops at start. | none | No | `src/modules/course/supabase-storage.service.ts:17`, `:61` |
| `SUPABASE_SERVICE_ROLE_KEY` | Service key for that project. | Render | Same as `SUPABASE_URL`. | none | Yes | `src/modules/course/supabase-storage.service.ts:17`, `:63` |
| `SUPABASE_BUCKET_NAME` | Name of the storage bucket. | Render | No | `course-lessons` | No | `src/modules/course/supabase-storage.service.ts:27` |
| `YOUTUBE_API_KEY` | YouTube Data API key, used to pick videos for lessons. | Render | No: read when first needed. Without it the API starts and the video lookup answers "YouTube is not configured." | none | Yes | `src/modules/course/youtube.service.ts:50` |
| `MCP_ALLOWED_HOSTS` | Host names the MCP endpoint (`POST /mcp`) answers to, comma separated, no port or scheme. Stops DNS rebinding. | Render: the API's own host name | No | `localhost`, `127.0.0.1`, `[::1]` only | No | `src/modules/mcp/mcp-host.guard.ts:11` |
| `TRUST_PROXY` | How many reverse proxies stand in front of the API (a hop count). It decides which client IP the sign-in rate limiter sees. A value that is not a whole number stops the API at start. | Render | No | unset = none (`X-Forwarded-For` is ignored) | No | `src/config/configure-app.ts:53`, `src/main.ts:18` |
| `AUTH_COOKIE_SECURE` | `true` or `false`: whether the sign-in cookies are Secure. | Render | No | Secure when `NODE_ENV=production` | No | `src/modules/identity/auth-cookies.ts:55` |
| `AUTH_COOKIE_PATH_PREFIX` | Path the browser sees the API under (the web app's `/api` rewrite); the refresh cookie's path is this plus `/auth/refresh`. | Render | No | `/api` | No | `src/modules/identity/auth-cookies.ts:59` |
| `SENTRY_DSN` | Turns on error reports to Sentry. Empty or unset means off: nothing is started and nothing is sent. | Render | No | unset (off) | Yes (treat the DSN as private) | `src/observability/error-reporting.ts:40` |
| `SENTRY_ENVIRONMENT` | The environment name shown in Sentry. | Render | No | the value of `NODE_ENV`, else `development` | No | `src/observability/error-reporting.ts:47` |

### Optional, with defaults

| Variable | What it does | Where set | Required | Default | Secret | Read in |
| --- | --- | --- | --- | --- | --- | --- |
| `POLICY_MAX_FILE_BYTES` | Largest policy PDF a PM may upload, in bytes. A value outside 1 to 52428800 stops the API at start. | Render | No | `10485760` (10 MB) | No | `src/modules/policy/policy.config.ts:32` |
| `POLICY_MAX_PAGES` | Most pages read from one PDF. 1 to 500. | Render | No | `100` | No | `src/modules/policy/policy.config.ts:33` |
| `POLICY_PARSE_TIMEOUT_MS` | Time allowed to read one PDF, in milliseconds. 1 to 120000. | Render | No | `20000` | No | `src/modules/policy/policy.config.ts:34` |
| `SCHEDULED_JOBS` | `off` starts none of the four background jobs (tests, a second API instance). Anything else leaves them on. | Render; CI sets `off` | No | on | No | `src/scheduler/scheduled-jobs.service.ts:47` |
| `ASSESSMENT_SWEEP_CRON` | When the assessment deadline sweep runs (five-field cron; an invalid value is ignored). | Render | No | `*/10 * * * *` | No | `src/scheduler/scheduled-jobs.config.ts:29` |
| `ARCHIVE_DEPARTED_CRON` | When departed users are archived. Time zone Asia/Dhaka. | Render | No | `5 0 * * *` | No | `src/scheduler/scheduled-jobs.config.ts:35` |
| `NIGHTLY_GROWTH_CRON` | When streaks and automatic badges are recalculated. Asia/Dhaka. | Render | No | `10 0 * * *` | No | `src/scheduler/scheduled-jobs.config.ts:42` |
| `RATE_LIMIT_CLEANUP_CRON` | When expired sign-in rate-limit counters are deleted. Asia/Dhaka. | Render | No | `20 0 * * *` | No | `src/scheduler/scheduled-jobs.config.ts:49` |
| `AUTH_RATE_LIMIT_<POLICY>_MAX` and `AUTH_RATE_LIMIT_<POLICY>_WINDOW_SECONDS` | The sign-in rate limits: how many attempts and over how many seconds. Ten policies: `LOGIN`, `LOGIN_IP`, `LOGIN_ACCOUNT`, `REFRESH`, `PASSWORD_FORGOT`, `PASSWORD_FORGOT_IP`, `PASSWORD_FORGOT_ACCOUNT`, `PASSWORD_RESET`, `ACCOUNT_PROVISION`, `ACCOUNT_PASSWORD_RESET` (so twenty variables). A value that is not a positive whole number stops the API at start. | Render | No | per policy in `src/modules/identity/rate-limit.ts:46` (for example `LOGIN`: 10 per 900 s) | No | `src/modules/identity/rate-limit.ts:65` (the names), `:98` (the read) |
| `AI_DEV_SMALL` | `true` makes an AI course outline 2 modules of 2 lessons instead of 5 of 4. | Local `.env` | No | off | No | `src/modules/course/ai-course.service.ts:77` |

### Local development helpers only

Never set these on a shared or production server.

| Variable | What it does | Where set | Required | Default | Secret | Read in |
| --- | --- | --- | --- | --- | --- | --- |
| `IDENTITY_EXPOSE_DEV_TOKENS` | `true` returns the raw password-reset token in the API answer, so the flow works without a mail provider. Ignored in production. | Local `.env` | No | off | No | `src/modules/identity/identity-env.ts:23` |
| `ERP_PROVIDER` | `dummy` (sample data) or `http` (the real client, still an empty stub). `dummy` in production stops the API. | Local `.env` | No | `dummy` outside production, `http` in production | No | `src/modules/attendance/erp/erp.module.ts:14` |
| `ERP_DUMMY_MODE` | With the dummy client: `normal`, `fail`, `empty` or `slow`. Another value means `normal`. | Local `.env` | No | `normal` | No | `src/modules/attendance/erp/dummy-erp.client.ts:58` |
| `ATTENDANCE_DUMMY_BOOT` | `false` stops the API from creating sample attendance data at start. It never runs in production or on a database that is not on this computer. | Local `.env` | No | `true` | No | `src/modules/attendance/sync/dev-bootstrap.service.ts:51` |
| `SEED_PASSWORD` | Password of every account `pnpm db:seed` creates. The seed refuses a database that is not on this computer unless this is a strong value, and refuses `NODE_ENV=production`. | Local `.env` | Only to seed a database that is not on this computer. | a public demo password (this repository is public) | Yes when it is a real password | `prisma/seed/seed.ts:38`, `:48` |

### One-off operator command

`src/modules/identity/cli/provision-initial-pm.ts` creates the very first PM and its workspace. Set these for one run only, never in a shared file. The command refuses to run once a PM exists.

| Variable | What it does | Where set | Required | Default | Secret | Read in |
| --- | --- | --- | --- | --- | --- | --- |
| `PROVISION_WORKSPACE_NAME` | Name of the workspace to create. | The shell, for one run | Yes for the command | none | No | `src/modules/identity/cli/provision-initial-pm.ts:81` |
| `PROVISION_PM_NAME` | The PM's name. | The shell, for one run | Yes for the command | none | No | `src/modules/identity/cli/provision-initial-pm.ts:82` |
| `PROVISION_PM_EMAIL` | The PM's email. | The shell, for one run | Yes for the command | none | No | `src/modules/identity/cli/provision-initial-pm.ts:83` |
| `PROVISION_PM_ID` | Login ID for the PM. | The shell, for one run | No | one is made | No | `src/modules/identity/cli/provision-initial-pm.ts:105` |
| `PROVISION_PM_PASSWORD` | The PM's first password. Better typed at the hidden prompt: anything that can read the process environment can read it. | The shell, for one run | No: the command asks when it is unset | prompt | Yes | `src/modules/identity/cli/provision-initial-pm.ts:95` |

## Web app (`apps/web`)

| Variable | What it does | Where set | Required | Default | Secret | Read in |
| --- | --- | --- | --- | --- | --- | --- |
| `API_ORIGIN` | Where the web server forwards `/api/...` (a rewrite). Server side only: the browser never sees it. Next.js fixes the forwarding when the site is built, so change it and redeploy. On Vercel it is the API's public address, without a trailing slash. | `apps/web/.env.local`; Vercel | No locally. On Vercel the site needs it, or it forwards to `localhost`. | `http://localhost:4000` | No | `next.config.ts:13` |
| `NEXT_PUBLIC_API_URL` | The API's public address, shown only on the MCP setup screens (an MCP agent calls the API directly). It is put into the browser code at build time, so it is visible to everyone and must never be a secret. | `apps/web/.env.local`; Vercel | No | `http://localhost:4000` | No (public by design) | `src/lib/api-client.ts:20` |
| `NODE_ENV` | Set by Next.js itself (`development` for `next dev`, `production` for a build). It switches the Content-Security-Policy between a development and a production script rule. Do not set it by hand. | Next.js | No | set by Next.js | No | `next.config.ts:3` |

## Tests only (set on the command line)

None of these belongs in an `.env` file or in the examples. Set them in front of the command, for one run.

| Variable | What it does | Required | Default | Secret | Read in |
| --- | --- | --- | --- | --- | --- |
| `TEST_DATABASE_URL` | The database the e2e specs that write rows use. The name must contain `test` and the host must be this computer. Without it those specs are skipped. | For those specs | unset (skipped) | Yes (a connection string) | `test/support/modules/growth-core/testing/test-db.ts:63` and the `test/*.e2e-spec.ts` files |
| `E2E_CONFIRM_TEST_DB` | Must be `yes` next to `TEST_DATABASE_URL`: a second confirmation that the database is a throwaway one. | With `TEST_DATABASE_URL` | unset | No | `test/support/modules/growth-core/testing/test-db.ts:67` and the `test/*.e2e-spec.ts` files |
| `PERF_DATABASE_URL` | The database of the performance and latency tests. It must be the local `bs23_perf` on port 5433. | For `latency.e2e-spec.ts` | unset | Yes | `test/support/perf-harness.ts:25` |
| `PERF_BASE_DATE` | The base date of the performance seed (`prisma/seed/seed-perf.ts`) and the harness. | No | `2026-12-07` | No | `prisma/seed/seed-perf.ts:39`, `test/support/perf-harness.ts:19` |
| `QUERY_COUNTS_OUT` | A file path: the latency spec writes the query counts it measured there as JSON (used for `docs/test-reports/load/LATENCY.md`). | No | not written | No | `test/e2e/latency.e2e-spec.ts:113` |
| `UPDATE_LATENCY_FIXTURES` | `1` rewrites the latency fixtures from the current run (only on code you trust). | No | off | No | `test/e2e/latency.e2e-spec.ts:28` |

The test helpers `test/support/modules/growth-core/testing/test-env.ts` and `test/support/modules/learning/testing/test-env.ts` set `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` to random values for a test run when they are unset, so a spec does not need them on the command line. The k6 load tests (`load-tests/k6`) take `BASE_URL`, `PM_EMAIL`, `TRAINEE_ID`, `VUS`, `DURATION`, `SEED_PASSWORD`, `PERF_PM_PASSWORD` and `PERF_MEMBER_PASSWORD` through `k6 run -e NAME=value`; see `load-tests/k6/README.md`.

## CI (`.github/workflows/ci.yml`)

CI sets the variables it needs for a run with throwaway values; nothing is stored in the repository or in GitHub settings. `DATABASE_URL` and `DIRECT_URL` point at a database that exists only for the run (`ci:ci@localhost:5432/bs23_ci`); `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are made with `openssl rand -hex 32` and never printed; `WEB_APP_URL`, `MAIL_PROVIDER=console`, `LESSON_STORAGE=local` and `SCHEDULED_JOBS=off` make the API start in a test run; `TEST_DATABASE_URL` and `E2E_CONFIRM_TEST_DB=yes` point the writing e2e specs at the throwaway database `bs23_test`. `TURBO_TELEMETRY_DISABLED` and `NEXT_TELEMETRY_DISABLED` switch off the build tools' telemetry.

## Keeping this page true

When code starts to read a new variable, add it to the example it belongs to and to a table here in the same pull request. `turbo.json` passes `DATABASE_URL`, `DIRECT_URL` and `PORT` through to tasks and treats `NEXT_PUBLIC_*` and `API_ORIGIN` as inputs of the build: a variable the web build reads must be listed there too, or a cached build can use an old value.
