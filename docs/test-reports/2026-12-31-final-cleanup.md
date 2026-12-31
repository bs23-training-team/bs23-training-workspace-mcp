# Test report: final cleanup before the move to a new repository (2026-12-31)

The cleanup changes where files are (every test now sits in one test folder per app), the documents and the dependency lock. It must not change what the software does, so the test numbers before and after have to be the same. They are.

## How the numbers were taken

| | |
| --- | --- |
| Before (step 0) | commit `391d86b` (`develop`, after PR #81), a clean tree, 2026-12-31 about 12:36 (UTC+6) |
| After | commit `d8e1db5` (the last commit of the cleanup branch before this report), 2026-12-31 between about 13:05 and 13:20 (UTC+6) |
| Machine | MacBook Air, Apple silicon (arm64), macOS 26.0.1, Node v26.13.0, pnpm 12.16.1 |
| Database | the local `postgres:18-alpine` container on port 5433; the e2e tests ran on `bs23_test` there. No hosted database was used. |
| Commands | `pnpm --filter api test`, `pnpm --filter web test`, `TEST_DATABASE_URL=… DATABASE_URL=… DIRECT_URL=… (all the local bs23_test) E2E_CONFIRM_TEST_DB=yes pnpm --filter api test:e2e`, `pnpm lint --force`, `pnpm knip`, `pnpm knip --production`, `pnpm audit`, `pnpm audit --prod` |

## Tests

| Suite | Before: files | Before: tests | After: files | After: tests | Same? |
| --- | --- | --- | --- | --- | --- |
| API unit (`pnpm --filter api test`) | 203 passed | 3005 passed | 203 passed | 3005 passed | yes |
| Web (`pnpm --filter web test`) | 51 passed | 511 passed | 51 passed | 511 passed | yes |
| API e2e (`pnpm --filter api test:e2e`) | 76 passed, 1 skipped (77) | 801 passed, 8 skipped (809) | 76 passed, 1 skipped (77) | 801 passed, 8 skipped (809) | yes |

- `pnpm test` (turbo, both apps) was run twice with `--force`: both runs gave the same two lines as above.
- The skipped file is `latency.e2e-spec.ts`. It is skipped on purpose unless `PERF_DATABASE_URL` is set (see [README](README.md)); its 8 tests are the 8 skipped tests.
- The three suites find their files in the new places: `apps/api/test/unit/` (203 files), `apps/api/test/e2e/` (77 files: 30 that were next to their code and 47 that were in `apps/api/test/`), `apps/web/test/` (51 files). 308 files moved in `apps/api` (203 + 77 + 19 helpers + 9 JSON fixtures) and 51 in `apps/web`; 2 more report files moved to `docs/test-reports/load/`.
- No test was changed to make it pass. The edits in test files are the import paths, the five tests that read a file by its path and had to follow the move (`day-status.spec.ts`, `engagement-boundaries.spec.ts`, `account-provisioning.spec.ts`, `latency.e2e-spec.ts` for its fixtures folder, and the web `reset-password.test.tsx`), the ten lint warnings and the R11 wait (below).

### R11: two resets of the same trainee do not run at once

The test waited a fixed 50 ms for the first reset to hold its lock. It now waits until the first reset reaches its first write, which happens after the lock is taken. Run 20 times in a row (`vitest run … -t R11`): 20 passes, 3 tests each time.

### Things seen while running the suites (not caused by the cleanup)

- One full e2e run, started while the laptop was busy with other work (system load average over 30), took 361 s instead of 30 s and failed. Run again on the same code it passed in 27 s.
- One later full run failed one test of `identity.e2e-spec.ts` ("allows only one account when a PM and trainee are created concurrently with the same ID": no request succeeded where exactly one should). The same file passed 6 of 6 times when run alone, and the whole suite passed in the next run. It is a race between two database transactions and was not looked into further here.
- Running the whole e2e suite three times within 15 minutes made the two `real-login` specs fail with `429 Too many attempts`: they sign in from one address and share the limit of 50 sign-ins per address and 15 minutes with every other e2e run on the same database. Waiting for the window to pass (about 2 minutes) made the next run pass. The same limit exists before the cleanup; run the e2e suite once per 15 minutes on one database, or wait.

## Lint, dead code and audit

| Check | Before | After |
| --- | --- | --- |
| `pnpm lint --force` | 10 warnings, 0 errors | 0 warnings, 0 errors |
| `pnpm knip` | 2 configuration hints | 1 configuration hint |
| `pnpm knip --production` | clean | clean |
| `pnpm audit` | 11 vulnerabilities (4 low, 7 moderate) | 3 (3 moderate) |
| `pnpm audit --prod` | 9 vulnerabilities (4 low, 5 moderate) | 1 (1 moderate) |

**Lint.** The ten warnings were in three API tests (one import that was never used; nine places that referenced a method without binding it). They are fixed in the tests; no lint rule was switched off.

**knip.** The redundant `src/main.ts!` entry is removed. The `nest` entry in `ignoreBinaries` stays: knip says it is not needed in the normal run, but without it `pnpm knip --production` fails with "Unlisted binaries: nest", because the Nest CLI is a devDependency and the production run leaves devDependencies out. The one hint is the price of keeping the production run green; `knip.json` says so next to the entry.

**Audit.** Fixed without a major update: the lockfile was refreshed inside the declared ranges for `minimatch`, `hono`, `@hono/node-server` and `@isaacs/nonrecursive-glob-match`, and one override was added (`@nestjs/cli>minimatch: ^11.0.31`, same major version, because `@nestjs/cli` 12.1.0, the newest release, pins `minimatch` to the exact version 11.0.10). `cron` stays at 4.4.0. What is left, and why:

| Advisory | Package and path | In production? | Why it is left |
| --- | --- | --- | --- |
| GHSA-w5hq-g745-h8pq (moderate): missing buffer bounds check in `uuid` v3, v5 and v6 when `buf` is provided | `uuid` 8.3.2 through `exceljs` 4.4.0 (`apps/api`) | yes | `exceljs` 4.4.0 is the newest release and depends on `uuid` 8; the fixed `uuid` is 11.1.1, a major update of a package that the project does not use directly |
| GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 (moderate): `minimatch` | `minimatch` 10.2.6 through `eslint-config-next` and `@typescript-eslint/typescript-estree` (`apps/web`) | no, the web lint tool only | the fixed `minimatch` is 11.x, a major update, and `typescript-estree` asks for 10 |

`pnpm audit` (all levels) and `pnpm audit --prod` still exit with code 1, as they did before. CI fails only on high and critical advisories (`pnpm audit --audit-level=high`), and there are none.

## The other checks of the final run

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | passes (lockfile up to date) |
| `pnpm --filter api typecheck`, `pnpm --filter web typecheck` | pass |
| `pnpm build` (`--force`) | passes (4 of 4 tasks) |
| `pnpm run licenses` | 454 production dependencies, all on the allowlist |
| `bash scripts/check-migrations.sh origin/develop` | passes, 0 new migrations (no migration in this change) |
| `docker compose -f infra/docker-compose.yml config` | valid |
| gitleaks (the version CI uses) over the commits of the branch | no leaks |
