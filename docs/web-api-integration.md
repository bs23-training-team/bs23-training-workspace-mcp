# Connecting the web UI to your API module

**Audience:** every module owner (E01-E11). **Owner of this guide:** E11.
**Status:** the current state of the integration, checked against `develop` on 2026-12-05. Most modules
are connected; seven web features still keep some mock code (section 1).

The UI in `apps/web` was imported from a working prototype that ran on a **mock store**
(`apps/web/src/lib/mock`, kept in the browser's `localStorage`). Module by module, the screens now call the
real API through one shared client. This guide shows what is connected, what is still mock, and how an owner
connects the rest without breaking anyone else.

---

## 1. Where things are now

```
apps/web/src/
  app/**/page.tsx            thin: re-exports a page from features/ (routes are agreed with E01)
  features/<module>/
    pages/                   the screens of the module
    components/              components used by those screens
    api.ts                   the REAL API client of the module (async, uses lib/api-client.ts)
    mock-api.ts              only in the features listed below: what is still mock
    index.ts                 what other features may import
  lib/api-client.ts          the one shared client (E01): tokens, refresh, errors
  lib/mock/                  the mock store, seed data, types and selectors (E11 deletes this at the end)
  components/ui/             shared building blocks (packages/ui is an empty placeholder for now)
```

**Connected (real `api.ts`, no `mock-api.ts`):** `ai-assessment`, `attendance`, `course-roadmap`,
`dashboard`, `engagement`, `notifications`, `policy`, `reports`. `shell` has no API of its own.

**Real `api.ts` and still a `mock-api.ts` (7 features):** `assessment`, `auth`, `catalog`, `directory`,
`gamification-core`, `learning`, `sprint`. Run `git grep mock-api` to see what is left. What remains is
partly the old screens and partly helpers other modules still import (the sprint file says so in its header).

**`lib/mock` still exists.** It is imported by those seven features, by `app/page.tsx` and by
`components/ui/ui.tsx`. `features/auth/api.ts` also copies the signed-in account into it (the
"compatibility mirror"), so the not-yet-connected screens still see a current user. See
`apps/web/src/features/auth/README.md`.

Some features have more than one client file: `learning` has `assignment-api.ts` and `lesson-quiz-api.ts`,
`directory` has `profile-parts-api.ts`.

- Screens that read data with `useDB()` and call synchronous functions such as `createTrainee(...)` are the
  mock ones. A real API is asynchronous, so **such a screen needs a small rewrite** (loading, error,
  `await`). This is expected work, not a bug.
- Do not mix mock and real data on one screen.

## 2. Rules that do not change

1. **No business rules in `apps/web`** (architecture 3.3 rule 4). The mock contains rules because it
   had to; the real rule lives in the API. When you connect a screen, **delete the UI copy of the
   rule**, do not keep both. Rules currently only in the mock include: the attendance day rule, badge
   rules, XP and streak rules, sprint on-time check, assessment scoring, level calculation, archiving
   expired users, permission checks.
2. **Identity comes only from `req.user`.** The web never sends `x-actor-*` or `x-workspace-id`.
3. **Shared types go to `packages/contracts/src/<module>/`** and both sides import them.
4. **One module per PR, only your own files.** Shared files (`lib/mock`, `components/ui`, `app/**/layout.tsx`,
   `next.config.ts`, `package.json` dependencies) go through their owner: E01 shell, E10 ui, E11 tooling.
5. **Never commit `.env` files or secrets.** The repo is public. `NEXT_PUBLIC_*` variables are visible
   in the browser.
6. The mock's seed password and demo accounts are local only. The mock and the real API have
   **different data**: do not expect `u1` or `BS23001` from the mock to exist in Postgres.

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

**One shared client (E01).** To avoid ten different `fetch` wrappers, E01 provides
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

The first connection order was: auth and shell (E01), directory (E02), assessment, catalog and learning
(E03-E05), sprint and attendance (E06, E07), gamification-core, engagement and notifications (E09, E10),
dashboards (E01), reports (E08). Most of that work is done: every feature in section 1 has a real `api.ts`.

What is left is the mock code of the seven features in section 1, and then `lib/mock`. Before you connect a
screen, check that its API route exists on `develop`. Three things to know first:

- **Learning is not durable yet.** The topic quiz (`/learning/quiz`), the assignments (`/learning/...`) and
  their evaluations run on in-memory stores in the API. They are lost when the API restarts, and they are not
  shared between API instances. The lesson quiz (`/learning/lesson-quizzes`) is stored in the database.
- **E05 web flags.** The web hides these screens behind two build-time variables
  (`apps/web/src/features/learning/feature-flags.ts`, `apps/web/.env.example`):

  | Variable | Turns on | Default |
  |---|---|---|
  | `NEXT_PUBLIC_E05_ASSIGNMENTS` | the PM and learner assignment screens and menu entries | off |
  | `NEXT_PUBLIC_E05_QUIZZES` | the PM quiz generator, the learner topic quiz and its entry card | off |

  A flag is on only when its value is exactly `true`; unset, empty, `false` and `1` all leave it off. They are
  `NEXT_PUBLIC_` variables, so Next.js reads them **when it builds** and puts the value in the browser code.
  **Keep both unset in production, and in the environment that runs the production build**, until the
  stores are durable. The flags hide the web screens only: the routes are still served, and the API routes
  have no gate.
  The Learning part of a user's profile for a PM (`features/directory/components/user-learning.tsx`) reads
  `GET /learning/users/:userId/progress` from the in-memory assignment store. That read is also behind
  `NEXT_PUBLIC_E05_ASSIGNMENTS`: while the flag is off it is never requested and the "Assignment results" card
  is not shown. The roadmap and course progress on the same tab come from the database and are always shown.
- **Mock accounts.** The mock demo accounts no longer sign in. Use the API seed.

## 6. Steps to connect one more screen

For every screen of your module that still reads the mock:

1. **API first.** The endpoint exists on `develop`, has an e2e or service test, and its request and
   response types are in `packages/contracts/src/<module>/`.
2. **Write the call** in `features/<module>/api.ts` using the shared client and the contract types.
3. **Rewrite the screen.**
   - Replace `useDB()` selectors with a fetch (a small hook; `features/course-roadmap/useAsyncData.ts` is
     one example in use).
   - Show three states: loading, error (with the API's message), data.
   - Mutations are `async`. Show the API's error text instead of re-checking the rule in the UI.
   - Keep light input checks (required field, email format) only for fast feedback. The API decides.
4. **Delete the UI copy of the rule** and the `mock-api.ts` functions nobody imports any more.
5. **Check it by hand** against the real API: sign in as a PM and as a user from the **API seed**
   (not the mock accounts), do the whole flow, then do it with a wrong input and with the wrong role
   (it must be refused by the API, not hidden by the UI).
6. **Open the PR** (section 8).

When the last screen of your module no longer imports `mock-api.ts`, delete the file, delete
`fixtures.ts` if you had one, and remove your part of `lib/mock`. E11 removes `lib/mock` when every
module is done. (Step 0, renaming each `api.ts` to `mock-api.ts` and adding an empty `api.ts`, was done in
PR #41.)

## 7. Known problems

- **CORS.** `main.ts` calls `enableCors` with the origins from `WEB_ORIGIN` (default
  `http://localhost:3000`; staging and production must set it). `*` is refused and cookies are not
  enabled. The web app no longer calls the API host from the browser (it uses the `/api` rewrite), so CORS now serves only a direct caller such as a tool on another origin; cookies never cross origins. If your `apps/api/.env` is older than
  `.env.example`, add the `WEB_ORIGIN` line (not required for local work).
- **Tokens are in `HttpOnly` cookies** (`docs/architecture.md` 6.1). Do not read or store tokens in the web code.
- **The compatibility mirror** in `features/auth/api.ts` is temporary: it is overwritten from the API on
  every sign-in and page load, so mock screens never change who is signed in.
- **Learning stores.** See section 5.
- **Not re-checked in this update.** These older notes may be out of date: the attendance day rule (FR-ATT-08),
  badge rules (FR-GAM-06) and the account credentials flow (FR-AUTH-08) were first built in the UI mock only;
  an automatic badge award has no awarding PM while `BadgeAward.awardedById` is not nullable; public
  holidays and ERP sync status had no data source in the API. Check the code before relying on them.

## 8. Pull request rules

- Title: `feat(<module>): connect <screen> to the API`. Other types: `fix`, `refactor`.
- Description: what changed, and **How was it tested?** with real command output and what you clicked.
  A screenshot of the working screen helps.
- Required checks must be green: `Lint, typecheck, test, migrations, build`, `Migration guard`,
  `PR title`. E11 reviews. The author squash-merges after approval. No admin bypass on someone else's PR.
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
| Screen shows old fake data | The screen still imports `mock-api.ts` |
| Works for `u1`, not after connecting | The mock accounts do not exist in Postgres; use the API seed |
| `API_ORIGIN` has no effect | Restart `pnpm dev` after editing `.env.local` (rewrites are read at start) |
| Many type errors in `apps/api`, or tests fail with `... is undefined` right after a pull | `packages/contracts/dist` is old: run `pnpm --filter @bs23/contracts build` |

## 10. Open decisions

| # | Decision | Owner |
|---|---|---|
| 1 | ~~`httpOnly` cookies and the Next.js proxy~~ done 2026-12-13 | E01 |
| 2 | `WEB_ORIGIN` values for staging and production (local default is done) | E11 |
| 3 | A shared data-fetching helper and loading/error pattern (today each feature may bring its own, for example `course-roadmap/useAsyncData.ts`) | E11 |
| 4 | Whether to add a web test runner: `apps/web/package.json` has no test script yet | E11 |
