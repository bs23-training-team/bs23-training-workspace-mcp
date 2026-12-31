# Test reports

This folder holds the written results of the test runs, and this page says what each test suite covers, how to run it and where CI runs it.

## The suites

| Suite | What it covers | Where the files are | How to run it | Where CI runs it |
| --- | --- | --- | --- | --- |
| API unit tests | Services, controllers, guards, pure rules and the HTTP routes with in-memory fakes instead of a database. No database needed. | `apps/api/test/unit/` (same path as the file under `apps/api/src/`), fakes and fixtures in `apps/api/test/support/` | `pnpm --filter api test` (all packages: `pnpm test`) | Job `Lint, typecheck, test, migrations, build`, step "Unit tests" |
| Web tests | The rules and pages of the web app that need no browser (Vitest, pages rendered to static markup). | `apps/web/test/` (same path as the file under `apps/web/src/`) | `pnpm --filter web test` (all packages: `pnpm test`) | Same job, step "Unit tests" |
| API end-to-end tests | The API against a real PostgreSQL: migrations, CHECK constraints, unique indexes, transactions, races, real sign-in, the MCP endpoint, scheduled jobs. | `apps/api/test/e2e/` | `pnpm --filter api test:e2e` with a local test database, see [Running the e2e tests](../setup.md#running-the-e2e-tests) | Same job, step "API e2e tests (real PostgreSQL, includes identity)" on a throwaway `bs23_test` database |
| Latency and query-count test | The response bodies and the number of SQL queries of six endpoints on the performance seed. Skipped unless `PERF_DATABASE_URL` is set. | `apps/api/test/e2e/latency.e2e-spec.ts`, fixtures in `apps/api/test/support/fixtures/latency/` | See the top of that file and [load/LATENCY.md](load/LATENCY.md) | Not run by CI (it needs the local performance database) |
| k6 load tests | Smoke, load and stress runs of the API on one laptop, and the latency runs. | `load-tests/k6/` | See [load-tests/k6/README.md](../../load-tests/k6/README.md) | Not run by CI |
| Smoke test of the build | The built API starts and answers `/health/ready` with the database up. | CI step only | In CI only; locally run `pnpm build` and start `node apps/api/dist/main.js` | Same job, step "Smoke test (API starts and reaches the database)" |

The unit and end-to-end tests use Vitest. The unit tests set `SCHEDULED_JOBS=off`, so no test starts a timer that runs a job. The e2e tests refuse to write to a database whose name does not contain `test` or whose host is not this computer (`TEST_DATABASE_URL` and `E2E_CONFIRM_TEST_DB=yes`, see [environment](../environment.md)).

## The other checks (not tests, but run by CI)

| Check | What it finds | How to run it | CI job |
| --- | --- | --- | --- |
| Lint | Style and type-aware lint rules (`oxlint` for the API, ESLint for the web) | `pnpm lint` | `Lint, typecheck, test, migrations, build` |
| Typecheck | Type errors, tests included | `pnpm typecheck` | Same job |
| Migrations | Every migration applies to an empty database, the seed runs, the schema and the migrations are in sync | `pnpm db:deploy`, `pnpm db:seed` (CI order in `.github/workflows/ci.yml`) | Same job |
| Migration guard | A merged migration that was edited or deleted, or more than one new migration in a PR | `bash scripts/check-migrations.sh origin/develop` | `Migration guard` |
| Dead code | Unused files, exports and dependencies (`knip.json` says where it looks) | `pnpm knip` and `pnpm knip --production` | `Dead code (knip)` |
| Licences | A production dependency with a licence that is not on the allowed list (permissive licences only) | `pnpm run licenses` | `License check` |
| Dependency audit | Known advisories of the dependencies (CI fails on high and critical) | `pnpm audit` and `pnpm audit --prod` | `Dependency audit` |
| Secret scan | Secrets in the new commits | gitleaks | `Secret scan` |

## Reports

| Report | What it holds |
| --- | --- |
| [2026-12-31-final-cleanup.md](2026-12-31-final-cleanup.md) | The numbers before and after the final cleanup before the move to the new repository: tests, lint, knip and audit |
| [load/RESULTS.md](load/RESULTS.md) | The k6 smoke, load and stress results of 2026-12-07 on one laptop |
| [load/LATENCY.md](load/LATENCY.md) | The latency work on six endpoints: query counts and k6 numbers before and after |

A new report is a new file named `<date>-<what>.md` in this folder. Write the commit it was run on, the date, the machine, and for every suite the number of test files and tests that passed and were skipped.
