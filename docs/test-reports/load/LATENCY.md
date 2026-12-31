# Latency work: p99 < 50 ms on six endpoints (local)

Goal: p99 below 50 ms on `GET /dashboard/pm`, `/dashboard/me`, `/sprint/history`, `/sprint/summary`,
`/learning/roadmap` and `/directory/users`, with no change to any response body.

## How it is measured

- Database: `bs23_perf`, local Postgres 18 in Docker (`localhost:5433`). Seeded by
  `apps/api/prisma/seed/seed-perf.ts` (deterministic, idempotent, base date 2026-12-07).
- API: `node dist/main` (production build, Node 26.13.0) on port 4100, started with
  `ATTENDANCE_DUMMY_BOOT=false` so the dev attendance bootstrap writes nothing.
- k6: `load-tests/k6/latency.js`, 5 VUs, 60 s, 0.1 s pause between iterations, one request to each of
  the six endpoints per iteration (the PM and the member tokens are created once in `setup()`).
  Each number below is the **median of 3 runs** of each percentile.
- Queries per request: Prisma `query` events counted in test code only
  (`apps/api/test/e2e/latency.e2e-spec.ts`). A Prisma query event is one SQL statement sent by the client.
- Response check: `apps/api/test/e2e/latency.e2e-spec.ts` compares the full JSON of each
  endpoint with fixtures in `apps/api/test/support/fixtures/latency/`, captured from the code before any change.
  It calls the services directly with the clock frozen at the seed date (the controllers only pass the caller on).

Run it (placeholders, choose your own local-only values; they are never stored in the repository):

```bash
export PERF_PM_PASSWORD=<value> PERF_MEMBER_PASSWORD=<value>
# seed (refuses any database but localhost:5433/bs23_perf; stops if a password variable is missing)
DATABASE_URL=<local bs23_perf url> DIRECT_URL=<local bs23_perf url> pnpm --filter api db:seed:perf
# k6: pass the same two values with  -e PERF_PM_PASSWORD=<value> -e PERF_MEMBER_PASSWORD=<value>  (see load-tests/k6/README.md)
```

Machine: Apple M2 (8 cores), 8 GB RAM, Node v26.13.0, Postgres 18 (Docker), k6 in Docker (arm64).
k6, the API and Postgres share this one laptop.

Dataset: 1 workspace, 1 PM, 300 users (288 active), 8 courses x 4 modules x 5 lessons, 1,200 course
assignments (4 per user), 11,574 lesson-progress rows, 16 question sets, about 400 attempts, 11,454 sprint
submissions, 37,800 sprint tasks (60 days), 150 submitted skill evaluations, 30 recommendations.
Not seeded: attendance, leave, course requests (the dashboards read them and see none).

## Baseline

| Endpoint | p50 ms | p90 ms | p99 ms | queries/request | p99 < 50 ms |
|---|---|---|---|---|---|
| GET /dashboard/pm | 4933.8 | 6098.3 | 7979.1 | 7216 | FAIL |
| GET /dashboard/me | 30.8 | 39.6 | 93.6 | 34 | FAIL |
| GET /sprint/history | 7.1 | 12.1 | 15.3 | 3 | pass |
| GET /sprint/summary | 5.6 | 9.8 | 12.2 | 3 | pass |
| GET /learning/roadmap | 18.2 | 27.0 | 32.3 | 25 | pass |
| GET /directory/users | 11.3 | 20.3 | 42.9 | 5 | pass |

Reading: with 300 users, `/dashboard/pm` runs 7,216 queries (one `getRoadmap` per user, and each
`getRoadmap` runs about 6 queries per course). The other four endpoints already pass on this dataset in a
quiet run; `/dashboard/me` p99 is partly the PM dashboard taking the CPU at the same time. The earlier
numbers in the task (54-70 ms) came from the stress run with a 4-user dataset under load.

## After PR2 (`/dashboard/pm`: no N+1)

Change: the per-user `getRoadmap` loop is replaced by `LearningService.getContentProgress`, one SQL
statement that counts lessons and completed lessons per assignment in the database. The attempt list and the
workspace user list (only used for counts) became `groupBy`. Response bodies are unchanged (all fixtures pass).

| Endpoint | p50 ms | p90 ms | p99 ms | queries/request | p99 < 50 ms |
|---|---|---|---|---|---|
| GET /dashboard/pm | 69.9 | 143.1 | 220.5 | 17 | FAIL |
| GET /dashboard/me | 20.3 | 40.2 | 112.0 | 34 | FAIL |
| GET /sprint/history | 5.3 | 10.7 | 40.0 | 3 | pass |
| GET /sprint/summary | 4.3 | 8.7 | 44.7 | 3 | pass |
| GET /learning/roadmap | 16.5 | 28.1 | 86.7 | 25 | FAIL |
| GET /directory/users | 13.3 | 23.0 | 75.1 | 5 | FAIL |

`/dashboard/pm`: 7,216 -> 17 queries, p99 7,979 -> 220 ms (p50 4,934 -> 70 ms). It does not reach 50 ms yet; it
still reads about 1,200 assignments, 288 users and 150 evaluations per request. The query count no longer
grows with the number of users (test: 10 users and 100 users run the same number of queries).

Measurement caveat: during these runs the laptop's load average was 14-34 on 8 cores (macOS background
processes: appinstalld, syspolicyd and VS Code were using CPU), so every p99 here is inflated and noisy. The
other five endpoints did not change in this PR; their p99 moved only because of that noise and because the PM
dashboard, the heaviest request, runs at the same time in the same single Node process. The numbers must be
repeated on a quiet machine before they are compared across PRs.

Not changed on purpose (they return their rows, so a limit would change the API): the all-months
`SectorSnapshot` list. Recommendation: bound it to the months the chart shows.

## After PR3 (`/dashboard/me`: parallel reads, bulk roadmap)

Changes: `getRoadmap` reads all assigned courses, modules, lessons, prerequisites, topic states and
progress in a fixed set of queries (it ran about 6 per course); `traineeDashboard` starts the user, roadmap,
lesson-quiz, question-set and attempt reads together (`Promise.all`) instead of in two sequential rounds.
`/learning/roadmap` gets the same speed-up because it uses `getRoadmap`. Response bodies unchanged (fixtures pass).
The two perf e2e specs were merged into `apps/api/test/e2e/latency.e2e-spec.ts`: the query-count test creates
temporary users, and two files running in parallel changed the directory list under the snapshot test.

| Endpoint | p50 ms | p90 ms | p99 ms | queries/request | p99 < 50 ms |
|---|---|---|---|---|---|
| GET /dashboard/pm | 66.9 | 85.6 | 231.1 | 17 | FAIL |
| GET /dashboard/me | 11.5 | 18.7 | 41.8 | 16 | pass |
| GET /sprint/history | 5.1 | 7.7 | 16.2 | 3 | pass |
| GET /sprint/summary | 4.9 | 7.4 | 16.1 | 3 | pass |
| GET /learning/roadmap | 7.6 | 11.5 | 18.9 | 7 | pass |
| GET /directory/users | 12.5 | 18.5 | 42.6 | 5 | pass |

Host load average was still 14-16 on 8 cores during these runs (macOS background processes), so the margins
are thin and the p99 values are noisy.

## After PR4 (plans for the other four endpoints: no index needed)

Plans: the SQL of the four endpoints as the API sends it, before and after `ANALYZE` (no index was added, so this is the
only "after"; the plan dumps themselves were removed from the repository in the final cleanup, the findings stay here). Every statement runs in
0.03-0.23 ms. The large tables (`SprintTask` 37,800 rows, `SprintSubmission` 11,454, `LessonProgress` 11,574)
are all read through an existing index (`SprintTask_userId_date_idx`, `SprintSubmission_userId_date_key`,
`LessonProgress_userId_lessonId_key`). The only sequential scans are on tiny tables (`User` 288 rows,
`LessonContent` 160, `UserSkill`), where a scan is the cheaper plan. **So no migration is part of PR4**: an
index would not make any of these four endpoints faster, and the rule was to add one only where a plan
shows a scan or sort on a large table.

One real finding: the bulk seed left the tables without planner statistics, so the PM-dashboard progress query
(before) got a nested loop over `LessonProgress` (11 ms). After `ANALYZE` it uses one
sequential scan (6 ms). A trial composite index
`("workspaceId","userId","lessonId")` on `LessonProgress` was not chosen by the planner either way (tested inside
a rolled-back transaction). The seed now runs `ANALYZE` at the end.

| Endpoint | p50 ms | p90 ms | p99 ms | queries/request | p99 < 50 ms |
|---|---|---|---|---|---|
| GET /dashboard/pm | 62.4 | 77.6 | 144.9 | 17 | FAIL |
| GET /dashboard/me | 10.7 | 15.6 | 36.1 | 16 | pass |
| GET /sprint/history | 4.8 | 6.7 | 13.3 | 3 | pass |
| GET /sprint/summary | 4.9 | 7.0 | 15.2 | 3 | pass |
| GET /learning/roadmap | 7.1 | 9.6 | 17.4 | 7 | pass |
| GET /directory/users | 11.7 | 17.6 | 30.4 | 5 | pass |

(Same code as PR3; the difference is fresh statistics and a calmer machine, load average 7-12 instead of 14-16.)

Recommendations, not done (they change the API or need an extension):
- `/directory/users`: the name/ID search is `ILIKE '%text%'`, which no btree index serves. At far more than a few
  thousand users it needs `pg_trgm`; and the list should be paged by cursor. Both are API/extension changes.
- `SectorSnapshot` is read for all months; bound it to the months the chart shows.

## Phase 5: what the guard costs (no change made)

`/dashboard/pm` is the only endpoint still above 50 ms. `load-tests/k6/latency.js` runs it next to five other requests, so
its p99 includes waiting for the single Node thread. `load-tests/k6/floor.js` (5 VUs, 20 s each, one after the other, alone):

| Request | p50 | p90 | p99 |
|---|---|---|---|
| GET /health/live (no sign-in, no database) | 0.32 ms | 0.49 ms | 1.23 ms |
| GET /notifications/unread-count (sign-in check + 1 count query) | 2.91 ms | 3.68 ms | 6.26 ms |
| GET /dashboard/pm, alone | 59.98 ms | 70.48 ms | 92.24 ms |

An authenticated request costs about 2.6 ms more than the bare HTTP floor. That includes the guard's session
lookup and one count query, so the guard's share is at most 2.6 ms of any endpoint. It is not what keeps
`/dashboard/pm` above 50 ms: even alone it takes 60 ms at p50. In process, `getContentProgress` is about 10-16 ms
and the attendance days about 8 ms of a 39 ms call; the rest is Node work on about 1,200 assignments, 288 users
and 150 evaluations. Whether to cache sessions is the team lead's decision.
