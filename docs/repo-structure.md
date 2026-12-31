# Repository structure: what every folder is for

One repository holds the whole product (a **monorepo**): the website, the API, shared code, local
infrastructure, scripts and documentation. Why a monorepo and the other decisions:
[architecture.md](architecture.md).

## Where do I put my code?

| I am writing… | Put it in |
|---|---|
| A screen, form or table for a module | `apps/web/src/features/<module>/` |
| A page/route that shows a feature | `apps/web/src/app/...` (thin, imports the feature; agree the route with a maintainer) |
| An API route | `apps/api/src/modules/<module>/<module>.controller.ts` |
| A business rule | `apps/api/src/modules/<module>/<module>.service.ts` |
| A test for a service | `apps/api/test/unit/modules/<module>/<module>.service.spec.ts` (the same path as the file under `src/`) |
| A test that needs the database | `apps/api/test/e2e/`, named `*.e2e-spec.ts` |
| A test of a screen or a web helper | `apps/web/test/` (the same path as the file under `src/`) |
| Database tables | the section of the module in `apps/api/prisma/schema/schema.prisma` + one migration |
| A type both web and API need | `packages/contracts/src/<module>/index.ts` |
| A UI building block several modules use | `apps/web/src/components/ui/` |
| Demo data for everyone | `apps/api/prisma/seed/seed.ts` (reviewed by a maintainer) |
| Docker, CI, scripts, build config | `infra/`, `.github/`, `scripts/`, root files |

Never edit `apps/api/src/app.module.ts` or `packages/contracts/src/index.ts`: every module is already
registered and re-exported there.

Module folder names (who built each module is in [project-history.md](project-history.md)):

| API (`apps/api/src/modules/`) | Web (`apps/web/src/features/`) | Contracts (`packages/contracts/src/`) |
|---|---|---|
| `identity`, `notifications`, `dashboard` | `shell`, `auth`, `dashboard`, `notifications` | `identity`, `notifications`, `dashboard` |
| `directory` | `directory` | `directory` |
| `assessment` | `assessment` | `assessment` |
| `course` | `course-roadmap` | `course` |
| `learning` | `learning` | `learning` |
| `sprint` | `sprint` | `sprint` |
| `attendance` | `attendance` | `attendance` |
| `reports` | `reports` | `reports` |
| `growth-core` | `gamification-core` | `growth-core` |
| `engagement` | `engagement` | `engagement` |
| `policy` (+ `src/health`, `src/config`, `src/prisma`) | `policy` | `policy` |
| `ai-assessment` | `ai-assessment` | `ai-assessment` |
| `ai-tasks`, `mcp`, `mcp-tokens` (MCP pilot) | `ai-tasks`, `mcp` | `mcp` |

The MCP pilot modules (the AI task list that a Claude agent works through over MCP):

- API `ai-tasks`: the generic AI task queue (`AiTask`, one open task per target) and the PM routes under `/pm/ai-tasks` to list, summarise, requeue and cancel tasks. Feature modules register a handler per task kind.
- API `mcp`: the MCP endpoint, `POST /mcp` (stateless Streamable HTTP). It has the tools `list_ai_tasks`, `claim_ai_task`, `get_task_context` and `save_task_result`, and accepts only an MCP token.
- API `mcp-tokens`: `/mcp-tokens`, where a PM creates, lists and revokes the tokens an agent signs in with (only a hash is stored; the plaintext is shown once).
- Web `ai-tasks`: the PM page `/pm/ai-tasks` and the dashboard card that show the task list and its states.
- Web `mcp`: Settings > AI agent (MCP) for the PM: create and revoke tokens, and the command that connects an agent.

Every API module folder has a `<module>.module.ts`, registered in `src/app.module.ts`, and a README.
Every web feature folder has a README. The first modules began as empty skeletons; most now hold working
code, and the READMEs of the newer modules describe what the code does.

## The whole tree

```
bs23-training-workspace-mcp/
├── apps/                          ← the two runnable applications
│   ├── web/                       ← FRONTEND: Next.js website (port 3000)
│   │   ├── src/app/               ← routes: pages and layouts (App Router)
│   │   ├── src/features/          ← one folder per module's UI (18 folders)
│   │   ├── src/components/        ← shared UI building blocks (components/ui)
│   │   ├── src/lib/               ← the one API client and other shared helpers
│   │   ├── test/                  ← ALL web tests: the same path as the file under src/ (test/features/<module>/...)
│   │   ├── public/                ← static images and icons
│   │   ├── .env.example           ← web settings to copy into .env.local
│   │   ├── next.config.ts         ← Next.js settings (security headers, the /api rewrite)
│   │   ├── eslint.config.mjs      ← lint rules for the web
│   │   ├── vitest.config.mts      ← web tests (test/**/*.test.ts and *.test.tsx)
│   │   └── package.json           ← web dependencies and scripts
│   │
│   └── api/                       ← BACKEND: NestJS API (port 4000), the only place for business rules
│       ├── src/main.ts            ← starts the HTTP server
│       ├── src/app.module.ts      ← root module: every module is already registered here
│       ├── src/modules/           ← one folder per module's backend (17 folders), production code only
│       ├── src/health/            ← /health/live and /health/ready; reference shape for a module
│       ├── src/config/            ← checks required environment variables at startup
│       ├── src/observability/     ← error reports to Sentry (on when SENTRY_DSN is set)
│       ├── src/prisma/            ← PrismaService: the one database client
│       ├── src/scheduler/         ← the background jobs (deadline sweep, departed user archive, nightly streak and badge check)
│       ├── src/generated/         ← Prisma client, generated, not in git
│       ├── prisma/schema/
│       │   ├── base.prisma        ← generator + datasource
│       │   ├── schema.prisma      ← all tables, one section per module
│       │   └── README.md          ← how to change the schema, step by step
│       ├── prisma/migrations/     ← database change history (never edit a merged folder)
│       ├── prisma/seed/seed.ts    ← local demo data, `pnpm db:seed` (seed-perf.ts: the performance data)
│       ├── prisma.config.ts       ← tells Prisma where the schema is and which URL to use
│       ├── test/unit/             ← ALL API unit tests: the same path as the file under src/ (test/unit/modules/<module>/...)
│       ├── test/e2e/              ← ALL tests that need the database (*.e2e-spec.ts); modules/<module>/ for the ones of one module
│       ├── test/support/          ← fakes, fixtures and helpers of the tests (modules/<module>/..., fixtures/latency)
│       ├── .env.example           ← API settings to copy into .env
│       ├── .oxlintrc.json         ← lint rules for the API
│       ├── vitest.config.ts       ← unit tests (test/unit/**/*.spec.ts)
│       ├── vitest.config.e2e.ts   ← tests that need the database (test/e2e/**/*.e2e-spec.ts)
│       └── package.json           ← API dependencies and scripts
│
├── packages/                      ← code shared by web and API (not run on its own)
│   └── contracts/                 ← @bs23/contracts: shared TypeScript types, one folder per module
│
├── infra/
│   └── docker-compose.yml         ← local Postgres 18 (port 5433)
│
├── load-tests/
│   └── k6/                        ← k6 scripts (smoke, load, stress, latency) and their README; the results are in docs/test-reports/load/
│
├── scripts/                       ← helper scripts
│   ├── setup-local.sh             ← `pnpm setup:local`: whole local setup in one command
│   ├── check-migrations.sh        ← the `Migration guard` CI check
│   ├── check-licenses.mjs         ← the `License check` CI check (`pnpm run licenses`)
│   └── pr-labels.sh               ← picks PR labels from the changed paths
│
├── docs/                          ← documentation
│   ├── prd.md                     ← product requirements
│   ├── srs.md                     ← testable requirements and the traceability matrix
│   ├── user-story-flows.md        ← every user story: screen, API route, status
│   ├── architecture.md            ← architecture decisions and why they were made
│   ├── adr/                       ← one file per decision (ADR-0001 to ADR-0019)
│   ├── repo-structure.md          ← this file
│   ├── project-history.md         ← the team, who built what, the milestones of both repositories
│   ├── setup.md                   ← first-time setup on Mac / Windows (Git Bash) / Linux
│   ├── environment.md             ← every environment variable
│   ├── operations.md              ← the database snapshot before each migration and how to restore it
│   ├── web-api-integration.md     ← how the web talks to the API and how to add a screen
│   └── test-reports/              ← what each test suite covers, and the written results (load/ holds the k6 reports)
│
├── .github/
│   ├── workflows/ci.yml           ← CI, `Migration guard`, `Secret scan`, `Dead code (knip)`, `License check`, `Dependency audit`: must be green to merge
│   ├── workflows/pr-title.yml     ← `PR title` check: must be green to merge
│   ├── workflows/pr-labels.yml    ← adds labels to PRs (helper, not required)
│   ├── dependabot.yml             ← weekly dependency update PRs
│   └── pull_request_template.md   ← checklist shown on every new PR
│
├── CONTRIBUTING.md                ← team rules: branches, PRs, migrations, secrets
├── README.md                      ← project intro and quick start
├── LICENSE                        ← the licence of the code
├── package.json                   ← root scripts: dev, build, lint, test, typecheck, knip, licenses, setup:local, db:*, infra:*
├── pnpm-workspace.yaml            ← tells pnpm which folders are packages (and the dependency overrides)
├── pnpm-lock.yaml                 ← exact versions of every dependency (commit it, never edit by hand)
├── turbo.json                     ← task order (generate Prisma client → build / lint / test)
├── knip.json                      ← where the dead-code check looks
├── .gitleaksignore                ← findings of the secret scan that were checked and are not secrets
├── .nvmrc                         ← Node version (26), read by fnm
└── .gitignore                     ← files git never tracks (.env, node_modules, build output)
```

## Known structure exceptions

Facts about the tree today (checked 2026-12-22), where it differs from the rules above. Nothing here is a plan.

**Modules that write another module's tables.** The owner of a table is the module whose section holds it in `schema.prisma`.

| Module (writes) | Tables of another module | Where |
|---|---|---|
| `course` | assessment: `Recommendation`; learning: `CompletionEvent`, `LearnerTopicState`, `LessonProgress`; identity: `Notification`; ai-assessment: `FinalAssessment`, `FinalAssessmentEvent`; ai-tasks: `AiTask`, `AiTaskEvent` | mostly `course-deletion.service.ts` (deleting a course removes what depends on it) |
| `course` | ai-tasks: `AiCourseDraft`, `AiCourseLessonDraft` | `ai-course.service.ts`, `course-draft-cancel.ts`, the course outline and lesson handlers |
| `course` | ai-assessment: `FinalAssessment` | `course-assessment.service.ts` |
| `ai-assessment` | ai-tasks: `AiQuestionDraft`, `AiTaskEvent` | `ai-assessment.service.ts`, `final-assessment.service.ts`, `progress-questions.handler.ts` |
| `assessment` | ai-tasks: `AiQuestionBatch` | `expertise-question-set.handler.ts` |
| `directory` | identity: `User`, `Pm` | `user-edit`, `user-archive`, `user-activate`, `my-directory` and `my-pm-profile` services |
| `identity` | directory: `Membership`; growth-core: `XpRule` | `account-provisioning.service.ts`, `provisioning.ts`, `user-import/user-import.service.ts` (the team memberships of an uploaded user) |
| `identity` | directory: `FeedbackVersion` (the archive history line) | `user-import/user-import.service.ts`, through the plain function `archiveUserInTransaction` in `directory/user-archive-write.ts` (the code and its tests stay in `directory`; ADR-0018) |

**File naming in `apps/web` is mixed.** Component files (`.tsx`) are PascalCase in some features and kebab-case in others, sometimes inside one feature (PascalCase / kebab-case counts per feature: `course-roadmap` 21 / 0, `reports` 6 / 0, `assessment` 6 / 5, `directory` 3 / 15, `gamification-core` 2 / 7, `engagement` 0 / 6). Files of `apps/api` are kebab-case.

**Contracts folders without types.** `packages/contracts/src/` has a `catalog` folder (the starter name of the course types) but no `course` folder, which is the name of the API module. `catalog` and `identity` each hold only an empty `export {}`.

## Folders you will see locally but never commit

`node_modules/` (downloaded libraries), `.next/` and `dist/` (build output), `.turbo/` (task cache),
`src/generated/` (Prisma client), `.env` and `.env.local` (your real settings). Git ignores all of them.

## Root commands

| Command | What it does |
|---|---|
| `pnpm setup:local` | install, start Docker, apply migrations, generate the client, seed (safe to repeat) |
| `pnpm infra:up` / `pnpm infra:down` / `pnpm infra:logs` | start / stop / watch local Postgres |
| `pnpm dev` | run web + API with auto-reload |
| `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm build` | the same checks CI runs |
| `pnpm knip` · `pnpm knip --production` · `pnpm run licenses` | dead code (tests counted, then not counted) · the licence allowlist |
| `pnpm --filter api test:e2e` | API tests that need the local database |
| `pnpm db:validate` | check the Prisma schema |
| `pnpm db:migrate --name <change> --create-only` | create a migration without running it (then read the SQL) |
| `pnpm db:migrate` | apply your new migration locally |
| `pnpm db:deploy` | apply all merged migrations |
| `pnpm db:generate` | regenerate the Prisma client |
| `pnpm db:status` | show whether every migration is applied |
| `pnpm db:seed` | add the demo data |
| `pnpm db:studio` | browse the local database in the browser |
