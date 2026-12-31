# Architecture and Decisions

| Field | Value |
|---|---|
| Owner | Brain Station 23 (L&D); see [project-history.md](project-history.md) for the team that built it |
| Last updated | 2026-11-23 |
| Replaces | ADR 0001 (monorepo structure), ADR 0002 (module layering), ADR 0003 (login IDs as primary keys) |
| Status | §2–§9 implemented. ADR 0001's parts were presented at the kickoff (2026-11-06); ADR 0002 and 0003 were accepted (2026-11-20 and 2026-11-19). |

This is the one place for the project's architecture decisions and the reasons behind them.
To change a decision, open a PR that edits this file and adds a line to the [changelog](#12-changelog).
Folder-by-folder layout: [repo-structure.md](repo-structure.md). Machine setup: [setup.md](setup.md).
Day-to-day team rules: [CONTRIBUTING.md](../CONTRIBUTING.md).

The PRD and SRS are no longer stored in this repository (removed 2026-11-23). References below such
as "SRS" or user-story IDs (US13, COURSE-02) point to those documents; ask a maintainer for the current version.

## Decisions at a glance

| # | Decision | Section |
|---|---|---|
| 1 | One monorepo with pnpm workspaces + Turborepo | §2 |
| 2 | Each module is one folder with its own API, web and schema parts; modules talk only through exported services | §3 |
| 3 | Inside a module: thin controller → service with the rules → Prisma; web has no business rules | §3 |
| 4 | Login IDs (`PM002`, `BS23001`) are primary keys and never change or get reused | §4 |
| 5 | One `schema.prisma`, one migration history, at most one new migration per PR, no cascade deletes | §5 |
| 6 | Seeds only in local / test / staging, never production | §5 |
| 7 | Separate environments with separate credentials; secrets never in the repo | §6 |
| 8 | Short task branches off `develop`, squash merge, a maintainer reviews every PR, CI checks must be green | §7 |
| 9 | Exact version pinning (Node 26, pnpm 12.16.1, Prisma 7.10.1) | §9 |

---

## 1. Context

The BS23 Training Workspace was built by an 11-member team ([project-history.md](project-history.md)): ten
full-stack developers who each built one module end to end (UI, API, schema section, tests), and one DevOps
engineer. From the handover it is maintained by Brain Station 23 (L&D).

Constraints from the SRS that these decisions respect:

- **Stack:** Next.js + TypeScript (web), NestJS + TypeScript (API), PostgreSQL on Neon, Prisma ORM.
- **Authority:** NestJS owns permissions, scores, deadlines, approvals, XP and snapshots. Next.js
  Server Actions / route handlers may only proxy.
- **One schema:** one canonical Prisma schema and one migration history under the NestJS app.
- **Workers:** AI, ERP/Teams sync, PDF and mail run as durable jobs with status, timeout, retry and
  stale-result checks. In-memory events alone are not enough.
- **No outbox:** there is no `OutboxEvent` table and no outbox module. It was removed because
  no code ever read its rows. A change and its bell notice are committed together in one transaction
  (`recordAccountNotice` in identity, `NotificationsService` for the others). If a consumer is needed
  later, add the table and the reader together.
- **Scheduled jobs:** the API itself runs four jobs with `@nestjs/schedule` (`ScheduledJobsService`):
  the assessment sweep every 10 minutes, the archive of departed users at 00:05, the nightly
  streak and badge check at 00:10 and the cleanup of the expired sign-in rate-limit counters at 00:20
  (Asia/Dhaka). `SCHEDULED_JOBS=off` stops all four, and the cron texts are set in
  `ASSESSMENT_SWEEP_CRON`, `ARCHIVE_DEPARTED_CRON`, `NIGHTLY_GROWTH_CRON` and `RATE_LIMIT_CLEANUP_CRON`.
  There are no separate worker processes or CLI scripts for them, and the ERP sync is not scheduled.
- **Environments:** dev / test / staging / production are isolated with separate credentials; no
  production resets or seeds; tests run on real PostgreSQL, not SQLite.
- **Neon + Prisma:** pinned versions and lockfiles; pooled connection at runtime, direct connection
  for migrations.
- **Release gate:** locked install → lint/types → Prisma validate/generate → clean and upgrade
  migrations → tests → production build → E2E → staging migrations/smoke → controlled release.
  Any mandatory failure blocks the release.
- **Budget:** free tier for now; paid tools may come later if the product goes to production.

The main risk with ten developers is integration friction, not the code itself: different local
setups, conflicting migrations, broken shared types and "works on my machine" problems. Most
decisions below exist to reduce that friction.

---

## 2. Repository and tooling

### 2.1 Monorepo

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| **Monorepo** | One PR can change API + contract + UI together; one CI; shared config | Needs workspace tooling; CI must avoid rebuilding everything | **Chosen** |
| Polyrepo (web / api / packages separate) | Independent deploys | Contract drift, versioned shared packages, 3× CI, cross-repo PRs | Rejected |

### 2.2 Workspace tooling

| Option | Verdict |
|---|---|
| **pnpm workspaces + Turborepo**: fast installs, strict dependency isolation, task caching, `turbo prune` for Docker builds, low learning curve | **Chosen** |
| Nx: powerful, but more concepts to learn | Rejected (too heavy for this team now) |
| pnpm workspaces only: no task graph or caching | Rejected |

Turborepo runs `db:generate` (Prisma client) before every `build`, `typecheck`, `lint`, `test` and
`dev` task (`turbo.json`).

### 2.3 Background jobs (the worker and Redis plan below was not built)

> **Not built.** The plan below (Redis + BullMQ and a second entrypoint `worker.ts`) was replaced by [ADR-0008](adr/0008-background-jobs-inside-the-api.md): the jobs run inside the API with `@nestjs/schedule`, there is no `worker.ts`, and no code uses Redis. The Redis container was removed from the local Docker Compose on 2026-12-31 (a maintainers' decision). The text of this section is kept as the history of the decision.

| Option | Verdict at the time |
|---|---|
| **Redis + BullMQ** (`@nestjs/bullmq`): retries, backoff, timeouts, delayed jobs, job status | Chosen then; not built |
| pg-boss (Postgres queue): no extra service, but constant polling may keep Neon compute awake | Fallback |
| In-memory events / `setTimeout` | Ruled out by the SRS |

The plan was that workers run as a **second entrypoint inside `apps/api`** (`main.ts` = HTTP, `worker.ts` = job
processors): same code and image, deployed as a separate process. A separate `apps/worker` app was
rejected because it would duplicate modules, the Prisma client and config.

> Moot: no Redis is used, so the question of hosted Redis limits no longer arises.

---

## 3. Modules: ownership and layering

### 3.1 The modules

| API module (`apps/api/src/modules/`) | Web feature (`apps/web/src/features/`) | Section in `schema.prisma` |
|---|---|---|
| `identity`, `notifications`, `dashboard` | `shell`, `auth`, `dashboard`, `notifications` | `identity` |
| `directory` (trainees, teams, RND feedback) | `directory` | `directory` |
| `assessment` (expertise, attempts, evaluation, AI adapter) | `assessment` | `assessment` |
| `course` (courses, modules, lessons, assigning a course to a user, AI course generation) | `course-roadmap` | `catalog` (the `Course*` tables) |
| `learning` (roadmap, topic state, progress) | `learning` | `learning` |
| `sprint` (tasks, sheets, DS meetings) | `sprint` | `sprint` |
| `attendance` (ERP/Teams adapters, sync, leave) | `attendance` | `attendance` |
| `reports` (versions, PDF, mail) | `reports` | `reports` |
| `growth-core` (XP ledger, rules, levels, streaks, badges) | `gamification-core` | `growth-core` |
| `engagement` (quests, leaderboard, kudos) | `engagement` | `engagement` |
| `src/health`, `src/config`, `src/prisma`, `policy` (company policy page) | `policy` | `base.prisma`, migrations, seed, `policy` |
| `ai-assessment` (Progress Check: a PM assigns, the user takes it with a timer and proctoring, the PM reads the report) | `ai-assessment` | `ai-assessment` |
| Root config, `infra/`, `.github/`, `scripts/`, Dockerfiles, `turbo.json`, `docs/` | | |

Every feature module already has an empty `<m>.module.ts`, registered in `src/app.module.ts`, and an
empty `packages/contracts/src/<m>/index.ts`, re-exported from `src/index.ts`. Owners add their code
to those files and never edit `app.module.ts` or the contracts `index.ts`. Renaming a module folder is
a small PR reviewed by a maintainer.

### 3.2 Layering (MVC on NestJS + Next.js)

No top-level `models/`, `views/` or `controllers/` folders. The layers map onto the existing folders:

| Layer | Where it lives | Responsibility |
|---|---|---|
| Model | `apps/api/prisma/schema/schema.prisma`, `PrismaService`, optional `<m>.repository.ts` | Data shape and data access |
| Controller | `apps/api/src/modules/<m>/<m>.controller.ts` | HTTP in and out only |
| Business logic | `apps/api/src/modules/<m>/<m>.service.ts` | The rules of the module |
| View | `apps/web/src/features/<f>/` and `apps/web/src/app/` | What the user sees |
| Contract | `packages/contracts/src/<m>/` | Types shared by API and web |

```
web view ──HTTP──▶ controller ──▶ service ──▶ repository / PrismaService ──▶ database
                       │             │
                       └─ contracts ─┘   (types only, no logic)
```

### 3.3 Rules

1. **Controllers are thin.** Validate input, call one service method, return the result. No business
   rules, no Prisma. (Importing a generated Prisma *enum type* for a parameter is fine.)
2. **Services own the rules.** A service does not use `req`/`res`. It returns data or throws a domain
   error; the controller turns that into an HTTP response.
3. **Prisma stays below the controller.** `PrismaService` is injected only in services or
   repositories, never in controllers, never in `apps/web`.
4. **The web has no business rules.** `apps/web` shows data and sends user actions to the API.
5. **Modules talk through exports.** To use another module, import its NestJS module and call its
   exported service. Reading another module's tables is allowed; writing to
   them is not (for example, only growth-core writes XP and awards; engagement asks growth-core).
   A module may export a plain function that takes a transaction client, so a write can share a
   caller's transaction; the owner module keeps the code and its tests (for example
   `directory/user-archive-write.ts`, which the user upload calls; see ADR-0018).
6. **Shared shapes go to `packages/contracts`.** A type both web and API need lives in
   `packages/contracts/src/<m>/`.
7. **Identity comes only from `req.user`.** The auth guard (identity) sets `req.user`; a module reads who
   the caller is and which workspace they belong to from it and from nothing else. No `req.user`
   means `401`. Never read identity from headers, query, or body (for example `x-actor-pm-id`,
   `x-workspace-id`): anyone can send those. Tests build `req.user` directly (unit tests) or use
   the test auth helper once identity provides it. Until login exists, web pages use mock data and send
   no identity headers.

   **Shape of `req.user`** (set by the identity module's `JwtAuthGuard`, read-only):

   | Field | Meaning |
   |---|---|
   | `sub` | The login ID: `Pm.pmId` for a PM, `User.userId` for a user (for example `PM001`, `BS23001`). Not a UUID. |
   | `sid` | `Session.id` of the current session. |
   | `workspaceId` | The account's workspace, read from the database (not from the token). |
   | `role` | `'PM'` or `'USER'` (see §4.2). |

   Protect a route with `@UseGuards(JwtAuthGuard, RolesGuard)` and `@Roles('PM')` or
   `@Roles('USER')`; import `IdentityModule`. Do not define your own copy of this type or read
   `pmId` / `userId` from `req.user`: use `sub` and `role`. Every query must still filter on
   `req.user.workspaceId`.

### 3.4 Layout of one module

```
apps/api/src/modules/<m>/
├── <m>.module.ts
├── <m>.controller.ts
├── <m>.service.ts
├── <m>.repository.ts      # optional: only when queries get long or reused
└── dto/                   # request classes; shared response types go to contracts

apps/api/test/unit/modules/<m>/<m>.service.spec.ts   # unit tests: the same path as the file under src/; mock PrismaService and other modules' services
apps/api/test/e2e/modules/<m>/                       # tests that need the database
apps/api/test/support/modules/<m>/                   # fakes, fixtures and helpers of this module's tests

apps/web/src/features/<f>/
├── components/            # UI
├── hooks/                 # data fetching and UI state
├── api.ts                 # the only place that calls the API
└── types.ts               # re-export types from @bs23/contracts
```

Create files only when needed. **Reference implementation:** `apps/api/src/health/` (thin
controller, service with the check, a spec for each). Copy its shape when starting a module.

### 3.5 Enforcement

- Code review by a maintainer checks the rules above on every PR.
- Planned: an oxlint rule so `*.controller.ts` cannot import `PrismaService`, and an import check that
  `apps/web` never imports from `apps/api`. Until then the rules rely on review.

---

## 4. Data model rules

### 4.1 Login IDs are primary keys

There are two separate login tables and no role enum: which table a person is in decides their role.

- `Pm` for PMs (admins), primary key `pmId`, e.g. `BS1474`
- `User` for the 4 resource types (TRAINEE, CENTRAL_RND, INDUSTRIAL_ATTACHMENT, SBU), primary key
  `userId`, e.g. `BS2181`

These IDs are foreign keys in more than 30 tables. The usual alternative (a hidden uuid key plus a
unique code column) would make an ID change cheap, but we chose readable keys and simple joins.
That is only safe if the application keeps these rules:

1. **An ID never changes.** No API, screen or script updates `Pm.pmId` or `User.userId`. A typo is
   fixed by creating a new record.
2. **An ID is never reused.** A user who leaves keeps their row (`archivedAt` is set).
3. **An ID is unique across the whole system**, not only inside one workspace.
4. **New dashboard accounts use `BS` followed by exactly four digits.** PM and user accounts
   share the same ID range. Existing accounts keep their IDs, including legacy IDs such as
   `PM002` and `BS23001`. Initial PM bootstrap continues to allocate `PM` + number.
   Any further format change requires updating this document.
5. **One email belongs to one person.** The same email cannot be in both `Pm` and `User` (triggers
   `trg_pm_email` and `trg_user_email` in the `init` migration).

| Who | Action |
|---|---|
| identity | PMs sign in by work email and users by `userId`. Account creation validates the ID and returns `409` for duplicates across both tables, including archived accounts. |
| directory | The creating PM enters an available `BS` + four-digit ID in Add PM or Add User. User edits keep the original `userId`. |
| The reviewer | Rejects any PR that updates `pmId` / `userId` or adds an ID-change path. |

Cost: if an ID ever had to change, it would be a migration touching 30+ tables. The database cannot
stop ID reuse (rule 2); only code review can.

### 4.2 Other v1 schema decisions (2026-11-19)

- No `CourseVersion` table. A topic (`CourseModule`) belongs directly to a `Course`.
- No `TECHNICAL` badge kind. `BadgeAward.attemptId`, `projectUrl` and `projectReviewed` stay in the
  table, unused, for a later version. There is no CHECK for them: the old `// DB:` marker for it was removed
  from `schema.prisma` because no migration ever created it.
- The login role is `USER` (renamed from `TRAINEE` on 2026-11-25, to match the PRD and the team's wording "PM and user"): it is in `req.user.role` and means any `User` account, whatever its resource type. `TRAINEE` is now only one of the 4 resource types (`User.resource`). A PM has the login role `PM`. There is no role column: the role is the table the account was found in.
- Every relation uses `onDelete: Restrict`. History is kept with `archivedAt` / status columns
  instead of deleting rows.
- Rules Prisma cannot express are hand-written SQL at the end of the migration that introduces them
  (the `init` migration has 23 CHECK constraints, 2 partial unique indexes and 2 email triggers).
  They are marked `// DB:` in `schema.prisma`.
- `schema.prisma` has no explanatory comments (decision of E11, 2026-11-24). The only comments are the
  section titles and the `// DB:` markers above. What a field means is described in the PRD and in
  `packages/contracts`, not in the schema. A PR must not add or remove `// DB:` markers without changing
  the matching migration.
- Naming and pointer rules (they used to be written in the header of `schema.prisma`):
  - Model names are PascalCase, column names camelCase.
  - Every model has `id`, `workspaceId` (relation to `Workspace`), `createdAt` and `updatedAt`.
    Models with a login ID as primary key (`Pm`, `User`) are the exception for `id` (see 4.1).
    `AuthRateLimitBucket` (the sign-in rate-limit counters) is the one exception for `workspaceId` and `createdAt`: a request is
    counted before anybody has signed in, so there is no workspace, and its primary key is the hash of the counter key.
  - A column called `userId` always points to `User.userId`. A column called `pmId` or ending in
    `ById` always points to `Pm.pmId`.
  - A table used by both PMs and users (`Credential`, `AuthToken`, `Session`, `Notification`,
    `NotificationPreference`, `DsSheetCell`, `DsSheetCellVersion`) has both a `pmId` and a `userId`
    column, both optional, and a `// DB:` CHECK that exactly one of them is set.
  - `generator` and `datasource` live only in `base.prisma`.

### 4.3 Who sees and who changes users (decision of 2026-11-24; the writing rule changed on 2026-12-10)

- **`Pm` and `User` stay two tables in v1.** There is no shared `Account` table. A person who is both
  does not exist in v1; the email rule in 4.1 (one email in only one of the two tables) stays.
- **Every PM of a workspace views AND manages every user and every team of that workspace.** There is no
  "managing PM". Reading (lists, search, export, profile, XP, streaks, badges, kudos, review queue,
  reports, assessments, sprint, attendance, learning) and writing (Edit user, feedback, XP decisions and
  adjustments, streak freezes, badge awards and revokes, quest verification, Skill Assessment, Progress
  Checks, leave, manual attendance, grading, moving a user back from the Archive) are the same for every PM
  of the workspace. Archived users are visible to every PM. Feedback is private to PMs: a user never reads it.
- **`User.pmId` only records the PM who created the user.** It is not an access rule. A column or response
  field that used to say "managed by you" stays for the contract: `managedByYou` is always `true`.
- **A user sees only their own data** (and what the product shows to peers). The leaderboard is one board
  per workspace.
- **Notices for PMs go to every PM of the workspace**, one row each (`NotificationsService.notifyAllPms`),
  so each PM's notification preferences still apply. The `Pm` table has no active/inactive marker, so every
  PM of the workspace is told.
- **Where the rule lives:** each service filters on the workspace only; growth-core keeps the user filters in
  `visibility/pm-visible-users.ts` (`pmVisibleUsers`: active users, `pmReadableUsers`: all users of the workspace).
- **Always:** every query still filters on `req.user.workspaceId` (rule 3.3 #7). A PM of another workspace gets
  `404` (or `403` with code `FORBIDDEN_SCOPE` for a team) and nothing changes.

---

## 5. Database, migrations and seeds

### 5.1 One schema

All models are in **one file**, `apps/api/prisma/schema/schema.prisma`, with one commented section per
module. `base.prisma` (generator + datasource) is separate and owned by the maintainers. Prisma 7.10.1 reads every
`.prisma` file in the folder set in `prisma.config.ts`, so no other `.prisma` file may be added.
Owners edit only their own section. Step-by-step guide: `apps/api/prisma/schema/README.md`.

History: module owners drafted their models in separate files on a shared `schema/v1` branch; the DevOps
engineer combined them into one file and created the `init` migration (PR #12, 2026-11-19). The `schema/v1`
branch is retired.

### 5.2 Migration rules

1. **At most one new migration per PR.** Create it with
   `pnpm db:migrate --name <reason> --create-only`, read the generated SQL, then apply it.
2. **Never edit or delete a migration that is merged** to `develop`. Other databases have already run it.
3. **If `develop` gets a new migration before yours merges:** rebase, delete your own unmerged
   migration folder, generate it again, re-test.
4. **No cascade deletes.** `ON DELETE CASCADE` would delete historical evidence (SRS).
5. **No destructive change without a plan.** Dropping or renaming a column goes expand → copy data →
   contract, across separate releases, agreed with a maintainer first.
6. **Production migrations run only through the deploy pipeline** (`prisma migrate deploy`), never
   from a laptop.

Enforced automatically on every PR:

| Check | What it blocks |
|---|---|
| `Migration guard` (`scripts/check-migrations.sh`) | Changed or deleted merged migrations; more than one new migration folder; `ON DELETE CASCADE`; implicit join tables (`CREATE TABLE "_…"`). `DROP TABLE` / `DROP COLUMN` only warn. |
| CI step "Migrations apply cleanly to an empty database" | A migration that fails on an empty Postgres 18 |
| CI step "Schema and migrations are in sync" | A schema change without a migration (drift) |
| CI step "Seed runs on the migrated database" | A schema change that breaks the seed |

The upgrade test (from the previous release's database) is added once the first release exists.

### 5.3 Connections

| Variable | Used by | Neon endpoint |
|---|---|---|
| `DATABASE_URL` | Running API + worker (via `@prisma/adapter-pg` in `PrismaService`) | Pooled |
| `DIRECT_URL` | Prisma CLI: migrations (falls back to `DATABASE_URL`) | Direct (non-pooled) |

Locally both point to the same Docker database on port 5433.

In the MCP pilot, migrations against any shared database are run by hand; there is no migration workflow.

### 5.4 Seeds

- `apps/api/prisma/seed/seed.ts` (`pnpm db:seed`) creates the demo workspace `bs23`, PMs `PM001` and
  `PM002`, users `BS23001`–`BS23005` (one per resource type, plus a second Central R&D user with no departure date), a team, skills, an `XpRule` and two levels.
  All demo passwords are `Password123!` on a local database. On any database that is not on this
  machine the seed refuses to run unless `SEED_PASSWORD` is set to a strong value (the default is
  public because this repository is public).
- Seeds run in **local, test and staging only**. The script refuses to run when
  `NODE_ENV=production`. Production gets no seeds and no resets.
- Running the seed twice is safe; it does not create duplicates.
- Changes to the seed file are reviewed by a maintainer. Each module creates extra test data inside its own tests.
- Courses are not seeded yet: the real 50-course catalog is still an open decision.

---

## 6. Environments, secrets and configuration

| Environment | Database | Deployed from | Purpose |
|---|---|---|---|
| **local** | Postgres 18 in Docker Compose (host port **5433**) | developer machine | daily development |
| **ci/test** | Postgres 18 service container, fresh per run | GitHub Actions | automated checks on real PostgreSQL |
| **shared dev** | Neon `development` branch | manual migration by hand (pilot; no workflow) | team integration |
| **staging** | Neon (separate project or branch) | auto-deploy on merge to `develop` (planned) | integration, smoke tests, restore drills |
| **production** | Neon (separate, protected) | `develop` → `main` with manual approval (planned) | real users |

- Local Postgres uses the same major version as Neon's default (18), so behavior matches.
- Local Postgres is on host port **5433**, not 5432, so it never collides with a Postgres already
  installed on a developer's machine.
- Every environment has its **own credentials**.
- Hosting for web / API / worker is decided in Phase 3. Candidates: Vercel for `web`; Render, Railway or
  Fly.io for `api` + `worker`. Free-tier terms change often and must be checked before choosing.

Secrets:

1. Each app has its own example file (`apps/api/.env.example`, `apps/web/.env.example`) with every
   variable and a fake value. Real files (`apps/api/.env`, `apps/web/.env.local`) are git-ignored.
2. **The repository is public** (branch rulesets are only enforced on public repos on GitHub Free).
   A leaked secret must be revoked, not just deleted from the file.
3. Real secrets live in GitHub Environment secrets and the hosting provider's secret store.
4. Never put a secret in a `NEXT_PUBLIC_*` variable; those are shipped to the browser.
5. The API validates its config at startup (`apps/api/src/config/env.validation.ts`) and refuses to
   start, naming the missing variable.
6. Logs never contain credentials, private answers or leave reasons.
7. Planned: a secret scanner (e.g. gitleaks) in CI.

### 6.1 Before the first staging deploy

Checklist (every item must be done or consciously decided; some items need the identity module's auth on `develop`):

1. **Seed:** a strong `SEED_PASSWORD` (the seed enforces this on non-local databases).
2. **Dev tokens:** `IDENTITY_EXPOSE_DEV_TOKENS` is unset or `false`. It returns the password-reset
   token in API responses, and it is ignored only when `NODE_ENV=production`.
3. **JWT secrets:** `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are two different random values of at
   least 32 characters, kept in the host's secret store, never in the repository.
4. **Mail:** with `NODE_ENV=production` the API does not start while `MAIL_PROVIDER` is unset, and
   `console` is refused. Set `disabled` (the pilot) or `brevo` (needs the key and a sender address).
5. **Tokens in the browser (done, 2026-12-13):** no token is readable by page JavaScript.
   - The browser calls the API through the web app's own `/api` path, a Next.js rewrite
     (`/api/:path* -> API_ORIGIN/:path*`, `apps/web/next.config.ts`), so page and API are one site.
     `API_ORIGIN` is a server-side variable of the web host.
   - `POST /auth/login` and `POST /auth/refresh` set two cookies when the request carries
     `X-Requested-With: bs23-web` (the web app adds it): `bs23_at` (access token, `Path=/`,
     `Max-Age` 15 minutes) and `bs23_rt` (refresh token, `Path=/api/auth/refresh`, `Max-Age` the
     session's remaining life). Both are `HttpOnly`, `SameSite=Lax` and `Secure` (unless
     `NODE_ENV` is not production and `AUTH_COOKIE_SECURE` is not `true`). The response body of a
     browser sign-in has no tokens. A caller without the header (a script, a test) still gets the
     tokens in the body and no cookie.
   - `JwtAuthGuard` takes the access token from `Authorization: Bearer` first, else from the
     cookie. The MCP endpoint reads Bearer only.
   - **CSRF:** a request signed in by a cookie that changes data (anything but GET, HEAD,
     OPTIONS) must carry `X-Requested-With: bs23-web`, else 403. Bearer requests are exempt. The
     refresh route has the same rule when the token comes from the cookie.
   - `POST /auth/logout` clears both cookies and ends the session. A refused refresh clears them too.
     (`POST /auth/password/change` keeps the current session, as before, and ends the others.)
   - `localStorage` holds no token any more; the client deletes the old `bs23-api-tokens` value on load.
   - The web adds a `Content-Security-Policy` (no `unsafe-eval` in production), `Strict-Transport-Security`
     (production only) and `Permissions-Policy`.
6. **Rate limits:** set `TRUST_PROXY` (the number of proxies in front of the API; unset ignores `X-Forwarded-For`) for the chosen host and check the `ip=` in the login log lines after deploy.
   The sign-in counters are in the database (table `AuthRateLimitBucket`, one atomic statement per hit), so they survive a restart and are shared by every API instance: no Redis is needed for them (decided).
7. **Mock data:** the reports web feature uses mock data only when an explicit flag is set, never by
   default.

---

## 7. Git workflow, review and CI

### 7.1 Branches and PRs

- **Two long-lived branches:** `develop` (integration, default branch) and `main` (production,
  merged from `develop` at release time by a maintainer).
- **Short-lived task branches** (1–3 days) off `develop`, named `<type>/<short-task>`, e.g.
  `feat/course-request-api`. Types: `feat`, `fix`, `chore`, `docs`, `test`, `refactor`.
- **Rehearsal branches** `rehearsal/<short-task>` are local only and never pushed. Developers try work
  there first (with an AI agent, the seed data and tests), then copy only the files of the task to a fresh
  task branch for the PR. The step-by-step flow was in a team beginner guide that is not in this repository.
- **PR title** follows Conventional Commits: `type(scope): description` (lowercase type, optional
  lowercase scope). It becomes the squash commit message.
- **Squash merge** only. Remote branches are deleted automatically after merge; locally use
  `git branch -D` (squash merges are not detected by `-d`).
- Keep PRs small (ideally under ~400 changed lines). Fill in the PR template.

### 7.2 Review and merge

- **A maintainer reviews every PR.** During the pilot there was a single reviewer (decided 2026-11-16, see
  [project-history.md](project-history.md)). The `.github/CODEOWNERS` file was removed at the handover: code owners are
  to be set again in the new organisation once its team exists.
- The PR author merges after the approval and green required checks.
- Ruleset `protect-main-develop` on `main` and `develop`: PR required, 1 approval, required checks,
  no force push, no deletion. Admins can bypass; a bypass skips both approval and CI, so an admin
  merges only after checking that every job in the Actions tab is green.

### 7.3 Required checks

| Check | Workflow | Required |
|---|---|---|
| `Lint, typecheck, test, migrations, build` | `.github/workflows/ci.yml` | Yes |
| `Migration guard` | `.github/workflows/ci.yml` (PRs only) | Yes |
| `PR title` | `.github/workflows/pr-title.yml` | Yes |
| `Label PR` | `.github/workflows/pr-labels.yml`: adds `mod:<module>`, `schema`, `migration`, `seed`, `infra`, `docs`, `deps` labels from the changed paths | No (helper only) |

### 7.4 CI pipeline against the SRS release gate

| # | Gate step | Implementation | Status |
|---|---|---|---|
| 1 | Locked install | `pnpm install --frozen-lockfile` | Done |
| 2 | Lint / types | `pnpm lint`, `pnpm typecheck` | Done |
| 3 | Prisma validate / generate | `pnpm db:validate`; generate runs before every task | Done |
| 4 | Clean + upgrade migrations | `migrate deploy` on empty Postgres 18, seed, drift check | Clean + drift done; upgrade test after first release |
| 5 | Backend / domain / access / contract / idempotency tests | Vitest unit tests (`pnpm test`); DB-backed `*.e2e-spec.ts` tests (`pnpm --filter api test:e2e`) on the migrated and seeded CI database | Runner done; tests grow with modules |
| 6 | Production build | `pnpm build` | Done |
| – | API smoke test | Start the built API, wait for `/health/ready` | Done |
| 7 | PM / trainee E2E | Playwright against the built stack | Planned (Phase 3–4) |
| 8 | Staging migrations / smoke | Deploy to staging → `migrate deploy` → health + smoke | Planned (Phase 3) |
| 9 | Controlled release + recovery checks | Manual-approval production deploy; rollback + restore drill | Planned (Phase 4–6) |

Recommended extras (not in the SRS): secret scanning and dependency audit. Both run in CI now (the `Secret scan` and `Dependency audit` jobs).

---

## 8. Local development and Docker

- `pnpm setup:local` (`scripts/setup-local.sh`) does the whole local setup: locked install, creates
  `apps/api/.env` from the example if missing, starts Postgres, applies migrations, generates
  the Prisma client and seeds. It is safe to run again after every `git pull`. Details: [setup.md](setup.md).
- `infra/docker-compose.yml` runs Postgres 18 (`pnpm infra:up`, `infra:down`, `infra:logs`). There is no Redis.
- Ports: web 3000, API 4000, Postgres 5433.
- Team machines during the pilot: macOS for DevOps, Windows with Docker Desktop and **Git Bash** (no WSL) for the others.
- Planned (Phase 3): multi-stage Dockerfiles using `turbo prune`. `apps/api` builds one image that runs
  as `api` (`node dist/main.js`) or `worker` (`node dist/worker.js`), as a non-root user with health checks.

---

## 9. Version pinning

| Item | How |
|---|---|
| Node.js | **26** via `.nvmrc` + `"engines": ">=26 <27"` |
| pnpm | `"packageManager": "pnpm@12.16.1"` in the root `package.json` |
| Dependencies | Exact versions + committed `pnpm-lock.yaml`; install only with pnpm |
| Prisma | **7.10.1** exact (`prisma`, `@prisma/client`, `@prisma/adapter-pg`). Never added without a version (npm's `latest` pointed to an 8.0 release candidate on 2026-11-06). |
| Next.js / NestJS / Postgres | Next.js 16, NestJS 12, Postgres 18. Upgrades go in their own PR, coordinated with a maintainer. |

---

## 10. Observability

- `GET /health/live` (process up) and `GET /health/ready` (database reachable, HTTP 503 if not).
  Implemented. (A Redis check was planned for the first Redis feature; no Redis is used.)
- **Error reports.** Implemented: the API reports its unexpected errors (no HTTP status, or 5xx) to Sentry. It is
  on only when `SENTRY_DSN` is set, and every event is rebuilt from an allow-list of fields (route pattern instead of
  the real address, first line of the message masked, no body, cookies, headers, query string or user). The
  decision, the package choice (`@sentry/node` 10.60.0 with the API's own global exception filter) and what it
  does not cover (process crashes and failed background jobs) are in [ADR-0019](adr/0019-error-reports-with-sentry.md);
  how to turn it on and what is sent are in [apps/api/README.md](../apps/api/README.md) ("Error reports (Sentry)").
  The code is `apps/api/src/observability/`.
- Planned (later phases): structured JSON logs with request IDs and scrubbed private fields; job monitoring
  (queue depth, failed jobs, retries, ERP/Teams sync freshness, mail status); alerts on the error reports and
  uptime alerts (tools chosen in Phase 5).

---

## 11. Open questions

1. Hosting for staging / production (Phase 3, after checking free-tier terms).
2. ~~Hosted Redis provider and its limits (Phase 3).~~ Closed on 2026-12-31: Redis is not used (ADR-0008).
3. Isolated code runner for AI-01 (code execution with resource and network limits).
4. File storage for PDFs and profile photos.
5. Retention, recovery (RPO/RTO) and load targets.
6. Whether Cache Components (Next.js default) stays on (to confirm).
7. Where invitations are stored (identity; no table yet) and the identity SRS mismatch.
8. Content of the 50-course seed catalog.
9. Running the DB-backed e2e tests in CI (Postgres is already available there).
10. The lint rule from §3.5.

---

## 12. Changelog

| Date | Change |
|---|---|
| 2026-11-06 | Monorepo, pnpm + Turborepo, Node 26, Next.js 16, NestJS (ESM, Vitest, oxlint), Postgres 18 on port 5433, per-app env files, Prisma 7.10.1, CI gate steps 1–6 + smoke test, `@bs23/contracts` and `@bs23/ui`, module folders with owner READMEs. Repo made public for rulesets. |
| 2026-11-11 | Module layering (MVC) drafted. |
| 2026-11-16 | E11 becomes the only reviewer and the architecture/schema owner (earlier E01/E10). A second ruleset `ci-required` was tried and switched off. |
| 2026-11-19 | Final v1 schema (one `schema.prisma`) and `init` migration (PR #12). Login IDs as primary keys. No `CourseVersion`, no `TECHNICAL` badge. Local seed data (PR #14). |
| 2026-11-20 | Module layering accepted; empty skeletons for all 13 feature modules registered (PR #15). `pnpm setup:local`, `Migration guard`, seed in CI (PR #16). `PR title` check and auto labels (PR #17). Required checks: CI, `Migration guard`, `PR title`; `ci-required` ruleset deleted; head branches auto-deleted after merge. |
| 2026-11-23 | ADR 0001, 0002 and 0003 combined into this file. PRD, SRS, week 1 brief and the data-model template removed from the repository. Rule 3.3 #7 (identity only from `req.user`). e2e tests run in CI. |
| 2026-11-23 | Shape of `req.user` documented (`sub`, `sid`, `workspaceId`, `role`); login role `TRAINEE` vs resource type `TRAINEE` clarified. |
| 2026-11-24 | `schema.prisma` keeps only section titles and `// DB:` markers; its header rules moved to 4.2. |
| 2026-11-24 | Web connection started: step 0 renamed each web module's `api.ts` to `mock-api.ts` (PR #41); API now allows the web origin with CORS (`WEB_ORIGIN`, PR #49); guide `docs/web-api-integration.md` added. The unused `// DB:` marker for TECHNICAL badges removed from `schema.prisma`. |
| 2026-11-24 | Decisions recorded in 4.3: every PM reads every user, only the managing PM changes a user; `Pm` and `User` stay two tables in v1. |
| 2026-11-25 | The login role of a user is `USER` (was `TRAINEE`): `req.user.role` is `'PM'` or `'USER'`. `TRAINEE` stays only as a resource type. |
| 2026-11-25 | Shared Neon development database workflow (later removed in the MCP pilot repository; migrations are run by hand there). |
| 2026-11-26 | Web tokens: for local development the shared client keeps them in `localStorage`; `httpOnly` cookies are still required before staging (6.1). |
| 2026-12-13 | Dead code removed: the catalog module and screens, OpenRouter, F9 assignments and F10 topic quizzes, the lesson quiz code, every mail path except identity's `MailService` (reports email, the sprint approval mail), and unused dependencies and exports. The tables they used are dropped by a separate migration PR. |
| 2026-12-19 | Migration `20261219090000_drop_unused_tables` drops `LessonQuiz*` (5 tables), `CourseRequest`, `SectorSnapshot`, `MailDelivery` and `MailAttempt`, and their enums. It drops data on purpose (pilot, demo data only). |
| 2026-12-13 | Web tokens moved to `HttpOnly` cookies behind a same-site `/api` rewrite, with a CSRF header and CSP/HSTS/Permissions-Policy (6.1 item 5; audit B1). |
| 2026-11-30 | New module `policy` (E11): a PM uploads a policy PDF, reviews the extracted sections and publishes; every user reads the ACTIVE version. One ACTIVE version per workspace is a partial unique index. The original PDF is kept in the `PolicyFile` table behind a storage interface (S3 / R2 later), which is a first answer to open question 4 for this one case. |
| 2026-12-05 | Section 3.1 lists the modules added after the first skeletons: `course` and `course-roadmap` (E04, owner Hridrita), `ai-assessment` (E11, owner Isfak) and `policy` (already listed). |
| 2026-12-10 | 4.3 rewritten: every PM of a workspace views and manages every user and team of that workspace; `User.pmId` only records who created the user (`managedByYou` is always `true`); PM notices go to every PM of the workspace. |
| 2026-12-13 | The browser mock store (`apps/web/src/lib/mock`, localStorage key `bs23-workspace-db`) was removed. The web shows API data only: the shell, the landing page and the dashboard read the signed-in account from `GET /auth/me`, "Reset demo data", the browser archive sweep and the browser stale-approval alert are gone, and the old localStorage keys are deleted on load. |
| 2026-12-26 | Pilot cleanup finished (PR #67). The sprint task owner and category, the sprint notices, the outbox write of the sprint module and the unused code and schema are gone; migration `20261226090000_drop_unused_schema` drops the tables, columns and enum values and deletes the cancelled lesson quiz AI tasks. The API runs the assessment sweep, the archive of departed users and the nightly streak and badge check itself (`@nestjs/schedule`); the `assessment:worker` and the CLI scripts were removed. Completing the last lesson of a module marks it `MASTERED` and awards the module XP at once, and a confirmed course final with the verdict `READY_FOR_INDUSTRY` awards the final XP at once (each once; a PM can reverse it). Kudos XP still waits for a PM. CI also runs `knip`, `knip --production` and the license check. |
| 2026-12-26 | The 11 partial stories were finished (E11). Four XP rules now work: the daily cap on module XP (over it the event waits for a PM), the streak milestone XP (25 XP at every 5 days of a streak, once), the PM review multiplier (applied when a PM awards XP that waited) and the Monday engagement drop alert (a new "Engagement drop" notice for the PMs). Trainees see the reports a PM published, read only and printable, and a "Report published" notice tells them. The parts that could never show data were removed: the course approval filter and `Course.isApproved`, the dashboard exam counts, the sprint meeting banner (`GET /sprint/meeting`), the report PDF record route and the outbox. Migration `20261226145800_finish_partial_stories` drops the tables `Attempt`, `Response`, `QuestionSet`, `Rubric`, `IntegrityEvent`, `DsMeeting`, `ReportFile` and `OutboxEvent`, the column `Course.isApproved` and the attempt and question set columns that pointed at them, and adds the `STREAK_MILESTONE` XP source. |
| 2026-12-31 | Final cleanup before the move to a new repository: the team and its history are in [project-history.md](project-history.md), `.github/CODEOWNERS` was removed, and the E-numbers were replaced by module names in the documents and code comments (the ADRs and the dated rows of this table keep them). |
| 2026-12-31 | Section 10 now describes the error reports to Sentry that PR #79 added and points to [ADR-0019](adr/0019-error-reports-with-sentry.md); the other documents were brought up to date for v2.0.0 (documents only, no code change). |
