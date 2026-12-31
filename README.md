# BS23 Training Workspace (MCP pilot)

One workspace for PM-managed training and the trainee learning journey: skill assessment, learning roadmap, course finals and progress checks, daily sprints, attendance and leave, reports, notifications and gamification.

This repository is the **MCP pilot**, a copy of [bs23-training-workspace](https://github.com/bs23-training-team/bs23-training-workspace) taken at v1.2.0. The API makes no AI calls and holds no AI key: every AI step becomes a task that each PM's own Claude agent completes through the MCP endpoint `POST /mcp` ([ADR-0001](docs/adr/0001-ai-work-through-mcp.md)).

> **This repository is public.** Never commit `.env` files, keys, passwords, tokens or real personal data. The hosted pilot has held real staff data since December 2026; "demo data" means only the local seed (`pnpm db:seed`).

## Stack

| Part | Technology |
| --- | --- |
| Web | Next.js 16, React 19, TypeScript (`apps/web`) |
| API | NestJS 12, TypeScript, ESM (`apps/api`) |
| Database | PostgreSQL through Prisma 7 (Docker locally, Neon in the cloud) |
| Shared types | `packages/contracts` (`@bs23/contracts`) |
| Monorepo | pnpm workspaces and Turborepo, Node 26 (`.nvmrc`) |

`infra/docker-compose.yml` starts the local Postgres 18 (port 5433). Nothing else runs in Docker: the background jobs run inside the API, so there is no Redis.

## Quick start

Docker Desktop must be running.

```bash
fnm use
pnpm setup:local
cp -n apps/web/.env.example apps/web/.env.local
pnpm dev
```

- Web: http://localhost:3000
- API: http://localhost:4000 (health: `/health/live` and `/health/ready`)

`pnpm setup:local` installs the dependencies, starts the local database, applies the migrations, generates the Prisma client and adds demo data. The full guide, with demo accounts, tests and troubleshooting, is **[docs/setup.md](docs/setup.md)**.

## Common commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Runs the web app and the API |
| `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` | The checks CI runs |
| `pnpm knip`, `pnpm knip --production` | Dead code check (required in CI) |
| `pnpm licenses` | Dependency license check (required in CI) |
| `pnpm db:migrate`, `pnpm db:status`, `pnpm db:seed` | Local database work |
| `bash scripts/check-migrations.sh origin/develop` | The migration guard CI runs |

## Deployment

| Part | Where |
| --- | --- |
| API | Render free instance, `bs23-mcp-pilot-api.onrender.com`; the build applies the Prisma migrations |
| Web | Vercel, `bs23-mcp-pilot-web.vercel.app`; calls the API through a same-origin `/api/*` rewrite |
| Database | Neon free plan (6-hour history, one snapshot) |
| Keep-awake | cron-job.org calls `/health/live` |
| Mail | Brevo, for account messages only (`MAIL_PROVIDER=brevo`) |

Why it is set up this way: [ADR-0006](docs/adr/0006-hosting-on-free-plans.md). Rules for database changes: [ADR-0007](docs/adr/0007-database-change-rules.md). The variable names the API reads are in `apps/api/.env.example` and `apps/api/README.md`.

## Repository layout

```
apps/web      Next.js frontend (src/features/<module> per module; all tests in test/)
apps/api      NestJS backend, the only place for business rules (src/modules/<module> per module; all tests in test/)
packages/     shared code (contracts)
infra/        local Docker Compose
scripts/      setup and CI helper scripts
load-tests/   k6 load test scripts (their results are in docs/test-reports/load)
docs/         product, requirements, decisions, setup and architecture documents
```

## Documents

| Document | What it is for |
| --- | --- |
| [PRD](docs/prd.md) | The problem, goals, scope, success metrics and release plan |
| [SRS](docs/srs.md) | Testable requirements (functional and non-functional) and their traceability |
| [User stories and flows](docs/user-story-flows.md) | Every user story with its status and code evidence, and a flow diagram per module |
| [Architecture decisions](docs/adr/README.md) | Why the main design choices were made (ADR-0001 to ADR-0019) |
| [Setup guide](docs/setup.md) | First-time setup, daily commands, tests, troubleshooting |
| [Environment variables](docs/environment.md) | Every variable the code reads: what it does, where it is set, whether it is required, whether it is a secret |
| [Operations: database restore](docs/operations.md) | The snapshot before each migration and how to test a restore |
| [Architecture](docs/architecture.md) | How the system is built and its rules |
| [Project history](docs/project-history.md) | The team, who built what, and the milestones of this repository and of the first one |
| [Test reports](docs/test-reports/README.md) | What each test suite covers, how to run it, where CI runs it, and the written results: the [final cleanup report](docs/test-reports/2026-12-31-final-cleanup.md) (tests, lint, knip, audit) and the load tests ([results](docs/test-reports/load/RESULTS.md), [latency](docs/test-reports/load/LATENCY.md)) |
| [Repository structure](docs/repo-structure.md) | What every folder is for and where your code goes |
| [Web and API integration](docs/web-api-integration.md) | How the web talks to the API and how to add a screen |
| [Contributing](CONTRIBUTING.md) | Branches, PRs, migrations, secrets |
| Module READMEs | `apps/api/src/modules/<module>/README.md` and `apps/web/src/features/<feature>/README.md` |

The repository is the source of truth for these documents: a PR that changes behaviour updates the PRD, SRS, user stories or ADRs in the same PR.

## Status

The hosted pilot has held real staff data since December 2026. The entry criteria for real data in the [PRD](docs/prd.md) (section 12) are not all met. Status: privacy notice reviewed by Brain Station 23 and consent decided: requested, pending; the pilot's own Brevo key: pending; error tracking: Sentry error reports added (on when `SENTRY_DSN` is set on Render); a tested database restore: pending; reset and account mails reach Microsoft 365 inboxes: pending. The restore procedure is in [docs/operations.md](docs/operations.md). The repository is public but the software is not open source: all rights are reserved by Brain Station 23 PLC, see [LICENSE](LICENSE).
