# Connecting the web UI to your API module

**Audience:** everyone who works on a module. **Owner of this guide:** the maintainers.
**Status:** the current state of the integration, checked against `develop` on 2026-12-13. Every screen reads
and writes through the API; the browser mock store is gone.

The UI in `apps/web` was imported from a working prototype that ran on a **mock store**
(`apps/web/src/lib/mock`, kept in the browser's `localStorage`). That store was deleted on 2026-12-13, and the web
removes its old `localStorage` keys on load (`lib/legacy-storage.ts`). Every screen calls the real API through one
shared client. This guide shows how the web talks to the API and how to add a screen without breaking anyone else.

---

## 1. Where things are now

```
apps/web/src/
  app/**/page.tsx            thin: re-exports a page from features/ (routes are agreed with the owner of the web shell)
  features/<module>/
    pages/                   the screens of the module
    components/              components used by those screens
    api.ts                   the REAL API client of the module (async, uses lib/api-client.ts)
    index.ts                 what other features may import
  lib/api-client.ts          the one shared client (web shell): tokens, refresh, errors
  lib/types.ts, lib/result.ts  small shared types and the `Result` shape every api.ts returns
  components/ui/             shared building blocks
```

**Connected:** every feature with screens has a real `api.ts`: `ai-assessment`, `assessment`, `attendance`, `auth`,
`course-roadmap`, `dashboard`, `directory`, `engagement`, `gamification-core`, `learning`, `notifications`, `policy`,
`reports`, `sprint`. `shell` has no API of its own; it reads the signed-in account from `features/auth`
(`useSessionUser`, kept in memory from `GET /auth/me`).

The only things the browser keeps are the notification bell's seen ids, the skill quiz's page index (session storage)
and `bs23-api-refreshed-at` (when any tab last renewed the cookies).

Some features have more than one client file: `directory` has `profile-parts-api.ts`.

- A screen reads data with a small hook over `features/<module>/api.ts` (loading, error, data) and every change
  is `async`. No screen keeps its own copy of server data in the browser.

## 2. Rules that do not change

1. **No business rules in `apps/web`** (architecture 3.3 rule 4). The rule lives in the API (attendance day rule, badge and
   XP rules, sprint on-time check, assessment scoring, levels, archiving departed users, permission checks).
   Do not add a copy of it to the UI.
2. **Identity comes only from `req.user`.** The web never sends `x-actor-*` or `x-workspace-id`.
3. **Shared types go to `packages/contracts/src/<module>/`** and both sides import them.
4. **One module per PR, only your own files.** Shared files (`components/ui`, `app/**/layout.tsx`,
   `next.config.ts`, `package.json` dependencies) go through their owner: the web shell owner, the owner of `components/ui` (engagement), and the maintainers for tooling.
5. **Never commit `.env` files or secrets.** The repo is public. `NEXT_PUBLIC_*` variables are visible
   in the browser.
6. The hosted pilot holds real staff data (since December 2026). Demo data is only the local seed (`pnpm db:seed`); its accounts and passwords are for local work, never for a deployed site. Never paste real data into a test, a log, a screenshot or a pull request.

## 3. Run everything locally

Docker Desktop must be running. Windows users use Git Bash.

```
git checkout develop
git pull origin develop
pnpm setup:local
cp -n apps/web/.env.example apps/web/.env.local
pnpm dev
```

Web: http://localhost:3000 · API: http://localhost:4000. `pnpm setup:local` is safe to repeat after
every pull. If something fails, see `docs/setup.md`.

`apps/web/.env.local` needs `API_ORIGIN="http://localhost:4000"` (server side: the web app forwards `/api/...` there). `NEXT_PUBLIC_API_URL` is only the address shown on the MCP setup screens.

`pnpm setup:local` does not build `@bs23/contracts`, and the API reads it from `packages/contracts/dist`. After
every pull that touches `packages/contracts`, and before `pnpm --filter api typecheck` or
`pnpm --filter api test`, run:

```
pnpm --filter @bs23/contracts build
```

`apps/web` also depends on `@bs23/contracts` (`workspace:*`) and reads it from `packages/contracts/dist`. The root
commands (`pnpm dev`, `pnpm typecheck`, `pnpm lint`, `pnpm build`) go through Turborepo, which builds contracts first,
and CI uses them. A command that skips Turborepo, such as `pnpm --filter web typecheck`, does not build contracts:
run the build above first. Import types with `import type { ... } from '@bs23/contracts'`.

## 4. How the web talks to the API

Facts from the code on `develop` (verified by reading it, not by running it):

- Login is `POST /auth/login`. It returns `{ accessToken, refreshToken }` in the JSON body.
- Every protected route needs the header `Authorization: Bearer <accessToken>`. The access token is
  short-lived (15 minutes). `POST /auth/refresh` gets a new one. `GET /auth/me` returns the caller.
- There is **no global route prefix**: routes are `/auth/login`, `/me/growth`, `/leaderboard`, and so on.
- Errors come back with HTTP status and a JSON `message`.

**One shared client (web shell).** To avoid ten different `fetch` wrappers, the web shell provides
`apps/web/src/lib/api-client.ts`:

- `request<T>(path, options)` adds the `Authorization` header, retries once after a refresh on `401`,
  and throws an `ApiError` with the API's `message`, `status`, `code` and `details` (read from the top
  level or from `error`). An answer with no body gives `undefined`. `requestBlob(path)` is the same
  call for a protected file.
- The session ends (tokens cleared, `onSessionEnded` listeners called) only when the API refuses the
  refresh token (400, 401 or 403). On a network or server failure the tokens are kept.
- Tabs refresh one at a time (Web Locks, available on `https` and `localhost`), because a refresh
  token used twice ends every session of the account.
- The browser calls `/api/...` on the web app's own origin (a Next.js rewrite to `API_ORIGIN`). The tokens
  are `HttpOnly` cookies set by the API; the client never sees them, sends `credentials: "include"` and
  `X-Requested-With: bs23-web` (the API's CSRF check), and renews the cookies with `POST /auth/refresh`
  on a 401 (`docs/architecture.md` 6.1). Module owners must not store tokens or call the API host directly.

Connect protected routes through this client only. Every connected feature, including `reports`, now does.

## 5. What is connected, and what to connect next

The first connection order was: auth and shell, directory, assessment, catalog and learning,
sprint and attendance, gamification-core, engagement and notifications,
dashboards, reports. Most of that work is done: every feature in section 1 has a real `api.ts`.

Before you connect a
screen, check that its API route exists on `develop`. Two things to know first:

- **Assignments and topic quizzes are gone (2026-12-13).** The in-memory assignment, evaluation and topic quiz code, their
  screens, the `NEXT_PUBLIC_E05_ASSIGNMENTS` / `NEXT_PUBLIC_E05_QUIZZES` flags and the lesson quiz were removed from the pilot. The
  Skill Assessment (question sets and attempts) is separate and stays.
- **Accounts.** Sign in with the accounts of the API seed.

## 6. Steps to connect one more screen

For every new screen of your module:

1. **API first.** The endpoint exists on `develop`, has an e2e or service test, and its request and
   response types are in `packages/contracts/src/<module>/`.
2. **Write the call** in `features/<module>/api.ts` using the shared client and the contract types.
3. **Rewrite the screen.**
   - Fetch with a small hook ( `features/course-roadmap/useAsyncData.ts` is
     one example in use).
   - Show three states: loading, error (with the API's message), data.
   - Mutations are `async`. Show the API's error text instead of re-checking the rule in the UI.
   - Keep light input checks (required field, email format) only for fast feedback. The API decides.
4. **Keep the rule out of the UI.** The API decides.
5. **Check it by hand** against the real API: sign in as a PM and as a user from the **API seed**
   (not made-up accounts), do the whole flow, then do it with a wrong input and with the wrong role
   (it must be refused by the API, not hidden by the UI).
6. **Open the PR** (section 8).


## 7. Known problems

- **CORS.** `main.ts` calls `enableCors` with the origins from `WEB_ORIGIN` (default
  `http://localhost:3000`; staging and production must set it). `*` is refused and cookies are not
  enabled. The web app no longer calls the API host from the browser (it uses the `/api` rewrite), so CORS now serves only a direct caller such as a tool on another origin; cookies never cross origins. If your `apps/api/.env` is older than
  `.env.example`, add the `WEB_ORIGIN` line (not required for local work).
- **Tokens are in `HttpOnly` cookies** (`docs/architecture.md` 6.1). Do not read or store tokens in the web code.
- **Old browser data.** Versions before 2026-12-13 kept a mock store in `localStorage`; `lib/legacy-storage.ts`
  removes those keys on load.
- **Learning stores.** See section 5.
- **Not re-checked in this update.** These older notes may be out of date: the attendance day rule (FR-ATT-08),
  badge rules (FR-GAM-06) and the account credentials flow (FR-AUTH-08) were first built in the old UI mock;
  an automatic badge award has no awarding PM while `BadgeAward.awardedById` is not nullable; public
  holidays and ERP sync status had no data source in the API. Check the code before relying on them.

## 8. Pull request rules

- Title: `feat(<module>): connect <screen> to the API`. Other types: `fix`, `refactor`.
- Description: what changed, and **How was it tested?** with real command output and what you clicked.
  A screenshot of the working screen helps.
- Required checks must be green: `Lint, typecheck, test, migrations, build`, `Migration guard`,
  `PR title`. A maintainer reviews. The author squash-merges after approval. No admin bypass on someone else's PR.
- Before you ask for review run, from the repo root:

```
pnpm --filter web typecheck
pnpm --filter web lint
pnpm --filter web build
```

- Keep PRs small (about 500 changed lines or less). Split a big screen into several PRs.

## 9. Common problems

| Problem | Likely cause |
|---|---|
| Browser console: CORS error | The web origin is not in `WEB_ORIGIN` of the API (check scheme, host and port, no trailing slash), or the API was not restarted after changing `.env` |
| `401` on every call | No cookie (not signed in, or the rewrite is not forwarding `/api`: check `API_ORIGIN`), or the access token expired and was not refreshed |
| `403` "missing the X-Requested-With header" | A write call that did not go through `lib/api-client.ts` |
| `403` | The role is not allowed on that route: this is correct behaviour, fix the test user |
| `API_ORIGIN` has no effect | Restart `pnpm dev` after editing `.env.local` (rewrites are read at start) |
| Many type errors in `apps/api`, or tests fail with `... is undefined` right after a pull | `packages/contracts/dist` is old: run `pnpm --filter @bs23/contracts build` |

## 10. Open decisions

| # | Decision | Owner |
|---|---|---|
| 1 | ~~`httpOnly` cookies and the Next.js proxy~~ done 2026-12-13 | Web shell |
| 2 | `WEB_ORIGIN` values for staging and production (local default is done) | Maintainers |
| 3 | A shared data-fetching helper and loading/error pattern (today each feature may bring its own, for example `course-roadmap/useAsyncData.ts`) | Maintainers |
| 4 | Whether to add a web test runner: `apps/web/package.json` has no test script yet | Maintainers |
