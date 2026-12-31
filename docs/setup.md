# Local Development Setup

This guide takes you from zero to a running BS23 Training Workspace on your own machine:
website + API + database (with demo data).

**Time needed:** about 30–60 minutes the first time (mostly downloads).

If you get stuck, check [Troubleshooting](#troubleshooting) first, then ask a maintainer (DevOps) with
a screenshot of the full error.

Product and requirement documents: [docs/prd.md](prd.md), [docs/srs.md](srs.md),
[docs/user-story-flows.md](user-story-flows.md) and [docs/adr/](adr/).

---

## What you will run

| Part | Folder | URL / Port | What it is |
|---|---|---|---|
| Web | `apps/web` | http://localhost:3000 | Next.js frontend |
| API | `apps/api` | http://localhost:4000 | NestJS backend |
| Postgres 18 | Docker | `localhost:5433` | Main database (port **5433**, not 5432) |

---

## 1. Install the tools (one time)

You need: **Git, fnm (Node version manager), pnpm, Docker Desktop, GitHub CLI**.

### macOS

Install [Homebrew](https://brew.sh) if you don't have it, then:

```bash
brew install git fnm pnpm gh
brew install --cask docker
```

Turn on automatic Node switching (fnm reads our `.nvmrc` file):

```bash
echo 'eval "$(fnm env --use-on-cd --shell zsh)"' >> ~/.zshrc
source ~/.zshrc
```

### Windows (Git Bash)

Use **Git Bash** for every command in this guide. PowerShell is needed once (step 2); Ubuntu/WSL
is not needed.

1. Install **Git for Windows** (git-scm.com). At the line-ending question choose
   *Checkout as-is, commit Unix-style line endings*. Git Bash comes with it.
2. Install **Docker Desktop** (docker.com), restart, and keep Docker Desktop open while you work.
   Then, in **PowerShell**, once:
   ```powershell
   winget install Schniz.fnm
   winget install GitHub.cli
   ```
3. Open **Git Bash** (Start menu) and run:
   ```bash
   echo 'eval "$(fnm env --use-on-cd --shell bash)"' >> ~/.bashrc
   source ~/.bashrc
   fnm install 26 && fnm default 26
   npm install -g pnpm@12.16.1
   git config --global core.autocrlf false
   ```
   `core.autocrlf false` stops Git from changing line endings, which would otherwise show every
   file as modified and break lint.
4. In VS Code, make Git Bash the default terminal: **Ctrl + Shift + P** →
   *Terminal: Select Default Profile* → **Git Bash**.

`~/projects` in Git Bash is `C:\Users\<you>\projects`. If Docker Desktop reports a WSL error, run
`wsl --update` in PowerShell.

> ⚠ These Windows steps have not been tested on a team machine yet. If something here is wrong,
> tell a maintainer so this guide can be fixed.

### Linux

Install Git, fnm, pnpm, GitHub CLI and Docker Engine (with the Compose plugin) using each
tool's official instructions. Add your user to the `docker` group so you don't need `sudo`.

### Check everything

Open a **new** terminal window, then:

```bash
git --version
fnm --version
pnpm --version
docker --version
docker compose version
gh --version
```

Every command should print a version. "command not found" means that tool is not installed
or not on your PATH.

---

## 2. Set up Git and GitHub (one time)

```bash
git config --global user.name "Your Name"
git config --global user.email "the-email-you-use-on-github@example.com"
gh auth login
```

For `gh auth login` choose: **GitHub.com → HTTPS → Yes → Login with a web browser**.

Accept the repository invitation from `bs23-training-team` (check your email or GitHub
notifications) before cloning.

---

## 3. Get the code

```bash
mkdir -p ~/projects && cd ~/projects
gh repo clone bs23-training-team/bs23-training-workspace-mcp
cd bs23-training-workspace-mcp
```

> **Note:** in this pilot repository the remote `upstream` points to the old repository
> (`bs23-training-team/bs23-training-workspace`). Use it only to fetch fixes. Never push to it.

Install the Node version the project uses (from `.nvmrc`) and check it:

```bash
fnm install
fnm use
node --version
```

`node --version` must start with **v26**.

---

## 4. One-command setup

Make sure **Docker Desktop is open** (whale icon in the menu bar / system tray stops animating), then:

```bash
git checkout develop
git pull
pnpm setup:local
```

`pnpm setup:local` (`scripts/setup-local.sh`) does everything in order:

1. installs dependencies exactly as locked (`pnpm install --frozen-lockfile`)
2. creates `apps/api/.env` from `apps/api/.env.example` if it does not exist yet
3. starts Postgres 18 in Docker (`pnpm infra:up`)
4. creates the database tables (`pnpm db:deploy`)
5. generates the Prisma client (`pnpm db:generate`)
6. adds demo data (`pnpm db:seed`)

It ends with `Done. Start the apps with: pnpm dev`. It is safe to run again: the seed never creates
duplicates. Always use **pnpm**; never run `npm install` or `yarn` in this repo.

The script also sets `LESSON_STORAGE=local` in that file, so lesson files are written to `apps/api/.local-storage/` on your machine. Without this flag the API stores lessons in Supabase and refuses to start unless `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set. With `NODE_ENV=production` the API refuses `LESSON_STORAGE=local`, because lessons on the server disk are lost on the next deploy.

If you already have an `apps/api/.env` from before, the script does not change it: add `LESSON_STORAGE=local` and `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` by hand (two different values, each from `openssl rand -hex 32`), or the API will not start.

---

## 5. Create the web env file

`setup:local` creates only the API file. Create the web one by hand, once:

```bash
cp -n apps/web/.env.example apps/web/.env.local
```

The default values already match the Docker setup. `API_ORIGIN` (default `http://localhost:4000`) is where the web server forwards `/api/...`: the browser only ever calls the web app's own `/api` path, and the API's login cookies are set through it, so sign in at `http://localhost:3000`, not by calling port 4000 from a page. **Never commit `.env` or `.env.local`.**
Git is set up to ignore them.

---

## 6. Run and check

```bash
pnpm dev
```

Open in your browser:

- http://localhost:3000 → Next.js page
- http://localhost:4000/health/live → `{"status":"ok"}` (the API is running)
- http://localhost:4000/health/ready → status `ok` (the API can reach the database)

While it runs, the API also runs four background jobs: the Skill Assessment deadline sweep (every 10 minutes), the archive of departed users, the nightly streak and badge check and the cleanup of expired sign-in rate-limit counters (all three at night, Asia/Dhaka time). To switch them off on your machine, set `SCHEDULED_JOBS=off` in `apps/api/.env`. The times and the other settings are in `apps/api/README.md`, "Background jobs".

In a second terminal, check the database:

```bash
pnpm db:status
```

`Database schema is up to date!` means every migration has run. Stop the apps with **Ctrl+C**.

**Done.** Post a screenshot of the pages in the team group.

### Demo accounts (local only)

All demo accounts use the password `Password123!`. Never use it anywhere real.

| Account | Logs in with | Type |
|---|---|---|
| PM001, PM002 | `pm001@bs23.test`, `pm002@bs23.test` | PM |
| BS23001 | `BS23001` | TRAINEE |
| BS23002 | `BS23002` | CENTRAL_RND |
| BS23003 | `BS23003` | INDUSTRIAL_ATTACHMENT |
| BS23004 | `BS23004` | SBU |
| BS23005 | `BS23005` | CENTRAL_RND (no departure date) |

The seed also creates the workspace `bs23`, a team, 6 skills, an XP rule and 2 levels. Sign in with
these accounts at http://localhost:3000.

---

## Daily workflow (short version)

Start every new task like this:

`pnpm setup:local` picks up new dependencies and other people's migrations.

```bash
cd ~/projects/bs23-training-workspace-mcp
git checkout develop
git pull
pnpm setup:local
git checkout -b feat/your-task-name
pnpm dev
```

Rules for branches, commits and PRs: [CONTRIBUTING.md](../CONTRIBUTING.md). The step-by-step task flow
(rehearsal branch, testing with seed data, push) is in the team beginner guide shared by the maintainers.

### Useful commands

| Command | What it does |
|---|---|
| `pnpm setup:local` | full local setup (install, Docker, migrations, client, seed) |
| `pnpm infra:up` / `pnpm infra:down` | start / stop Postgres (data is kept) |
| `pnpm infra:logs` | show their logs (Ctrl+C to exit) |
| `pnpm dev` | run web + API with auto-reload |
| `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm build` | the same checks CI runs |
| `pnpm knip` · `pnpm knip --production` | the dead code checks CI runs (unused files, exports, types and dependencies; the second one leaves the tests out, so it also finds code that only a test uses; settings in `knip.json`) |
| `pnpm run licenses` | the license check CI runs: every production dependency must have a permissive license (`scripts/check-licenses.mjs`). Write `pnpm run licenses`: `pnpm licenses` alone is pnpm's own command |
| `pnpm --filter api test:e2e` | API tests that need the local database |
| `pnpm db:status` | are all migrations applied? |
| `pnpm db:studio` | browse the local database in the browser |
| `pnpm db:seed` | add the demo data again |

### Start the database from scratch

Deletes only your local test data:

```bash
docker compose -f infra/docker-compose.yml down -v
pnpm setup:local
```

Never run this, or any migration or seed, against a Neon / staging / production database.

**If you started the stack before Redis was removed (2026-12-31):** the old Redis container and its volume are still on your machine, and Docker may warn about an "orphan" container. Remove them once with:

```bash
docker compose -f infra/docker-compose.yml down --remove-orphans
docker volume rm bs23_redisdata   # only if it exists; it held nothing the project uses
```

Your Postgres data is not touched by `down` (no `-v`).

---

## Running the e2e tests

`pnpm --filter api test:e2e` runs the API tests that need a real database. Most of them are skipped
when `TEST_DATABASE_URL` is not set, and refuse to run unless **both** of these are set, so they never
touch your development data:

- `TEST_DATABASE_URL`: a **local** database whose name contains `test` (the tests check the name), for
  example `postgresql://bs23:bs23_local_password@localhost:5433/bs23_test`
- `E2E_CONFIRM_TEST_DB=yes`

Create the test database once, with Docker running (`pnpm infra:up`), and apply the migrations to it.
Write the localhost address into the command itself, for both variables, so nothing can fall back to
another database:

```bash
docker compose -f infra/docker-compose.yml exec postgres createdb -U bs23 bs23_test
DATABASE_URL=postgresql://bs23:bs23_local_password@localhost:5433/bs23_test \
DIRECT_URL=postgresql://bs23:bs23_local_password@localhost:5433/bs23_test \
pnpm db:deploy
```

Then run the tests:

```bash
TEST_DATABASE_URL=postgresql://bs23:bs23_local_password@localhost:5433/bs23_test \
E2E_CONFIRM_TEST_DB=yes \
pnpm --filter api test:e2e
```

The two real-login specs (`apps/api/test/e2e/modules/growth-core/http/real-login.e2e-spec.ts` and
`apps/api/test/e2e/modules/engagement/real-login.e2e-spec.ts`) follow the same rule: they read
`TEST_DATABASE_URL`, refuse a database without `test` in its name or without `E2E_CONFIRM_TEST_DB=yes`,
check `current_database()` once more, and skip themselves when the variables are not set. They need no seed.

The other older specs under `apps/api/test/e2e/modules` (growth-core, engagement, learning, attendance: they use
`createTestPrisma()` or start a Nest module themselves) still read `DATABASE_URL`, and most of them need the
seeded `bs23` workspace (`pnpm db:seed`). For a full run, set `DATABASE_URL` and `DIRECT_URL` to the same
local test database as well, in the same command:

```bash
DATABASE_URL=postgresql://bs23:bs23_local_password@localhost:5433/bs23_test \
DIRECT_URL=postgresql://bs23:bs23_local_password@localhost:5433/bs23_test \
TEST_DATABASE_URL=postgresql://bs23:bs23_local_password@localhost:5433/bs23_test \
E2E_CONFIRM_TEST_DB=yes \
pnpm --filter api test:e2e
```

Without that, those specs use the database from `apps/api/.env` and fail if it is behind the current
migrations. CI does the same: it creates `bs23_test`, runs `pnpm db:deploy` against it and sets
`TEST_DATABASE_URL` and `E2E_CONFIRM_TEST_DB=yes`; its `DATABASE_URL` is the seeded `bs23_ci`.

**Timeouts.** The e2e config (`apps/api/vitest.config.e2e.ts`) sets `testTimeout` and `hookTimeout` to 20 s.
The full suite runs many files in parallel against one database, so a test that takes a few hundred
milliseconds alone can pass vitest's default 5 s when the machine is busy. A test that still times out
alone at 20 s is a real fault.

---

## Troubleshooting

**`node --version` shows the wrong version (not v26)**
fnm is not active in this terminal. Close the terminal completely, open a new one, `cd` into
the project, and check again. Run `which node`. The path should contain `fnm`.

**`failed to connect to the docker API` / `Cannot connect to the Docker daemon`**
Docker Desktop is not running. Open it (macOS: `open -a Docker`), wait until the whale icon
stops animating, check with `docker info`, then run `pnpm setup:local` again.

**`P1001: Can't reach database server at localhost:5433`**
Postgres is not running. Open Docker Desktop, run `pnpm infra:up`, and check that `docker ps`
shows `bs23-postgres-1` as `healthy`.

**`pnpm db:status` says migrations "have not yet been applied", or `No migration found`**
Your database is behind `develop`. Run `pnpm setup:local`.

**TypeScript says `Property 'xyz' does not exist` on a Prisma model**
The Prisma client is old. Run `pnpm db:generate`.

**`port is already allocated` when Docker starts**
Something else is already using port 5433. Find it with:
```bash
lsof -i :5433
```
(macOS / Linux.)
Tell a maintainer what is listed before stopping anything.

**Port 3000 or 4000 already in use when running `pnpm dev`**
Another app (maybe an old `pnpm dev`) is still running. Close other terminals, or find it with
`lsof -i :3000 -i :4000`.

**Database connection / authentication errors from the API**
Check that `apps/api/.env` exists and that `DATABASE_URL` uses port **5433**. Port 5432 is often
used by a Postgres that is already installed on your machine, not our Docker one.

**zsh error such as `cd: too many arguments` after pasting a command**
The pasted line ended with a `# comment`. Run it again without the `#` part.

**pnpm prints "Update available! 12.16.1 → …"**
Ignore it. Everyone stays on 12.16.1.

**pnpm warns that commands are "shadowed" or you have two pnpm versions**
Run `which -a pnpm`. If more than one path is listed, tell a maintainer. The extra one has to be removed.

**Hydration warning in the browser mentioning `data-gr-ext-installed` or similar**
A browser extension (e.g. Grammarly) changed the page. It is not a bug in our code. Use an
incognito window or disable the extension for localhost.

**Something else**
Send a maintainer the command you ran, the **full** error output (as text, not only a photo), and your
OS.

## Deploy checklist: variables for the same-site setup

| Where | Variable | Value |
|---|---|---|
| Web host | `API_ORIGIN` | The API's origin, server side only, e.g. `https://api.example.com`. The web app forwards `/api/*` there. |
| Web host | `NEXT_PUBLIC_API_URL` | Only the address shown on the MCP setup screens (an MCP agent calls the API directly). The browser does not use it. |
| API host | `NODE_ENV` | `production`: turns on `Secure` cookies, and the API refuses to start without it on a hosted database. |
| API host | `WEB_ORIGIN` | The web app's origin. The browser no longer calls the API directly, so this only serves a direct caller (a tool on another origin). Cookies never cross origins. |
| API host | `AUTH_COOKIE_SECURE` | Optional. `true` or `false` overrides the default (`Secure` when `NODE_ENV=production`). Leave unset. |
| API host | `AUTH_COOKIE_PATH_PREFIX` | Optional, default `/api`. The refresh cookie's path is `<prefix>/auth/refresh`; it must equal the path the browser uses, i.e. the web app's rewrite prefix. |
| API host | `MAIL_PROVIDER` | `brevo` on the deployed API, with `BREVO_API_KEY`, `MAIL_FROM` and `WEB_APP_URL` (the web app's address, used in the sign-in and reset links) set in the host's own settings, never in the repository ([ADR-0016](adr/0016-account-mail-through-brevo.md)). `disabled` sends nothing; `console` is the local default and is refused with `NODE_ENV=production`. Required with `NODE_ENV=production`: the API does not start while it is unset. |
| API host | `TRUST_PROXY` | The number of reverse proxies in front of the API. Behind Vercel's rewrite and then the API host that is two proxies, so `2` if the API host's own proxy counts as one (check it, see below). Unset (the local default) ignores `X-Forwarded-For`. A value that is not a whole number stops the API at start. |
| API host | `MCP_ALLOWED_HOSTS` | The API's public host name, for MCP agents. |

**Check `TRUST_PROXY` after the first deploy.** The rate limiter keys on the client IP, so a wrong hop count either puts every user in one bucket (too low: the limiter sees the proxy's IP) or lets a client pick its own IP (too high). The API logs the IP it uses in every `security_event=login_failed` and `login_succeeded` line (`ip=...`) and logs the setting once at start (`trust proxy: N hop(s)`). Sign in from two different networks and confirm the two lines show two different addresses, and that neither is a Vercel or host address.

Both hosts must be reached over https in production (the cookies are `Secure`). With the web on `*.vercel.app` and the API on another host, the browser still sees one site, because it only talks to the web app's `/api`.
