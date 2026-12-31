# k6 load test results

Run on 2026-12-07 against the local API. Scripts: `load-tests/k6/smoke.js`, `load.js`, `stress.js` (see [load-tests/k6/README.md](../../../load-tests/k6/README.md)). Raw outputs (HTML reports, summary JSON, logs) are in `results/` and are not committed.

## Verdict

- **Smoke (1 VU) and load (20 VUs): pass.** Every threshold held, 0 failed requests.
- **Stress: 0 failed requests at every step, but the latency thresholds failed.** The API kept answering with 200s up to 1000 VUs. It never reached the 5% error abort, so the run completed.
- **Highest step where all thresholds still held: 100 VUs.** At 250 VUs the overall p99 went over 500 ms (11 of 12 ten-second windows), and p90 went over 200 ms. 250 VUs is the first failing step.
- **What failed first: API latency, not errors, and the laptop's CPU was already full at that point.** At 100 VUs the load average was about 7 on 8 cores, the API process about 54% of a core and Postgres about 90%. At 250 VUs, the first failing step, the load average reached 10.4 (more runnable work than cores), Postgres used about 140% of a core, and the Node process was at 70% median and up to 95% of one core. Throughput peaked at about 900 requests per second in that step and then fell to about 750-780 at 500 and 1000 VUs, while latency kept rising. Memory was never the limit. From 500 VUs on the API process sat at about one full core (it is single-threaded). Because k6, Docker, Postgres and the API share the same 8 cores, I cannot say how much of the 250 VU limit is the API itself and how much is the shared laptop. No request failed at any step.
- This is a baseline for this laptop and this tiny dataset. It is not a statement about production capacity (see caveats).

## Environment

| | |
|---|---|
| Machine | MacBook Air, Apple M2, 8 cores, 8 GB RAM, macOS 26.0.1 |
| API | NestJS built with `nest build`, started with `node dist/main` on Node v26.13.0, port 4000, on the host |
| Database | Postgres 18 (alpine) in Docker, local, port 5433, database `bs23_dev` |
| k6 | grafana/k6 v2.4.0 in Docker (arm64), reaching the API at `http://host.docker.internal:4000` |
| Data | Local seed: 4 users, 1 team (Team Alpha), PM001 |
| Load shape | 70% of VUs act as the trainee, 30% as the PM, 1 s sleep per iteration, read-only |

## Caveats (read before using these numbers)

- **Only 4 seeded users and one team.** Queries that scale with users, assignments or attempts (the dashboards above all) are nearly free here. Real data will be slower.
- **All VUs reuse one trainee token and one PM token from `setup()`.** Every request is the same user, so caching, row locks and per-user work look better or worse than a real mix. It also means the 1000 VUs are 1000 copies of two users.
- **One laptop runs k6, the API and Postgres together.** They compete for the same 8 cores and 8 GB. At 500 and 1000 VUs the load generator and Docker are part of the bottleneck, so the high-VU numbers understate what the API could do on its own hardware.
- Per-step numbers come from the 10-second windows in the k6 HTML dashboard export. k6's own thresholds were evaluated over the whole run, so they only say "failed" overall. CPU and memory were sampled by a small loop about once a minute (`docker stats` is slow), so they are coarse.
- Per-endpoint request counts for load and stress are derived (7 requests per trainee iteration, 6 per PM iteration); k6 does not export per-tag counts in the summary.

## Smoke: 1 VU, 1 minute (both journeys)

| Endpoint | Requests | p50 | p90 | p99 | Error rate | p99<500 ms |
|---|---|---|---|---|---|---|
| **All requests** | 693 | 6 ms | 26 ms | 45 ms | 0.00% | pass |
| `/health/live` | 53 | 3 ms | 5 ms | 9 ms | 0% | pass |
| `/dashboard/me` | 53 | 32 ms | 44 ms | 46 ms | 0% | pass |
| `/sprint/summary` | 53 | 8 ms | 11 ms | 24 ms | 0% | pass |
| `/sprint/history` | 53 | 6 ms | 8 ms | 16 ms | 0% | pass |
| `/notifications` | 53 | 5 ms | 7 ms | 46 ms | 0% | pass |
| `/notifications/unread-count` | 53 | 5 ms | 6 ms | 24 ms | 0% | pass |
| `/learning/roadmap` | 53 | 9 ms | 13 ms | 35 ms | 0% | pass |
| `/dashboard/pm` | 53 | 25 ms | 33 ms | 47 ms | 0% | pass |
| `/directory/users` | 53 | 7 ms | 10 ms | 15 ms | 0% | pass |
| `/notifications/unread-count (pm)` | 53 | 5 ms | 8 ms | 15 ms | 0% | pass |
| `/pm/sprint/weeks` | 53 | 5 ms | 7 ms | 17 ms | 0% | pass |
| `/pm/sprint/weeks/:id/sheet` | 53 | 7 ms | 9 ms | 29 ms | 0% | pass |
| `/pm/sprint/reports` | 53 | 6 ms | 8 ms | 14 ms | 0% | pass |

## Load: 0 to 20 VUs in 1 minute, hold 3 minutes, ramp down 30 seconds

Thresholds: p50<100, p90<200, p99<500 ms; failed requests <0.1%. All passed (26,485 of 26,485 checks).

| Endpoint | Requests | p50 | p90 | p99 | Error rate | p99<500 ms |
|---|---|---|---|---|---|---|
| **All requests** | 26489 | 10 ms | 64 ms | 128 ms | 0.00% | pass |
| `/health/live` | 2779 | 5 ms | 11 ms | 26 ms | 0% | pass |
| `/dashboard/me` | 2779 | 66 ms | 103 ms | 262 ms | 0% | pass |
| `/sprint/summary` | 2779 | 13 ms | 21 ms | 59 ms | 0% | pass |
| `/sprint/history` | 2779 | 9 ms | 15 ms | 71 ms | 0% | pass |
| `/notifications` | 2779 | 9 ms | 15 ms | 40 ms | 0% | pass |
| `/notifications/unread-count` | 2779 | 9 ms | 13 ms | 30 ms | 0% | pass |
| `/learning/roadmap` | 2779 | 18 ms | 28 ms | 54 ms | 0% | pass |
| `/dashboard/pm` | 1172 | 90 ms | 143 ms | 366 ms | 0% | pass |
| `/directory/users` | 1172 | 16 ms | 24 ms | 54 ms | 0% | pass |
| `/notifications/unread-count (pm)` | 1172 | 10 ms | 15 ms | 28 ms | 0% | pass |
| `/pm/sprint/weeks` | 1172 | 5 ms | 9 ms | 27 ms | 0% | pass |
| `/pm/sprint/weeks/:id/sheet` | 1172 | 6 ms | 9 ms | 27 ms | 0% | pass |
| `/pm/sprint/reports` | 1172 | 5 ms | 9 ms | 37 ms | 0% | pass |

## Stress: 50, 100, 250, 500 and 1000 VUs, 2 minutes each

Whole-run result: 393,800 requests, 0.00% failed, 100% of checks passed. The overall p99 threshold and 12 of 13 endpoint thresholds failed (only `/health/live` held). Whole-run numbers are dominated by the 250 to 1000 VU steps:

| Endpoint | Requests | p50 | p90 | p99 | Error rate | p99<500 ms |
|---|---|---|---|---|---|---|
| **All requests** | 393800 | 129 ms | 1.23 s | 3.28 s | 0.00% | FAIL |
| `/health/live` | 43822 | 1 ms | 5 ms | 50 ms | 0% | pass |
| `/dashboard/me` | 43822 | 412 ms | 2.42 s | 3.03 s | 0% | FAIL |
| `/sprint/summary` | 43822 | 166 ms | 898 ms | 1.27 s | 0% | FAIL |
| `/sprint/history` | 43822 | 117 ms | 666 ms | 1.06 s | 0% | FAIL |
| `/notifications` | 43822 | 117 ms | 676 ms | 1.04 s | 0% | FAIL |
| `/notifications/unread-count` | 43822 | 119 ms | 716 ms | 1.17 s | 0% | FAIL |
| `/learning/roadmap` | 43822 | 254 ms | 1.61 s | 2.30 s | 0% | FAIL |
| `/dashboard/pm` | 14507 | 755 ms | 4.55 s | 7.75 s | 0% | FAIL |
| `/directory/users` | 14507 | 194 ms | 1.36 s | 1.84 s | 0% | FAIL |
| `/notifications/unread-count (pm)` | 14507 | 126 ms | 836 ms | 1.18 s | 0% | FAIL |
| `/pm/sprint/weeks` | 14507 | 142 ms | 1.02 s | 1.71 s | 0% | FAIL |
| `/pm/sprint/weeks/:id/sheet` | 14507 | 148 ms | 1.61 s | 2.43 s | 0% | FAIL |
| `/pm/sprint/reports` | 14507 | 144 ms | 1.33 s | 1.96 s | 0% | FAIL |

Per step (median over the 10-second windows of the step; from the HTML dashboard export):

| Step | Requests per second | p50 | p90 | p99 (median window) | p99 (worst window) | Windows with p99>500 ms | Thresholds held |
|---|---|---|---|---|---|---|---|
| 50 VUs | 270 | 17 ms | 90 ms | 161 ms | 462 ms | 0 of 12 | **yes** |
| 100 VUs | 583 | 13 ms | 53 ms | 170 ms | 454 ms | 0 of 12 | **yes** |
| 250 VUs | 905 | 90 ms | 270 ms | 738 ms | 1.08 s | 11 of 12 | no |
| 500 VUs | 752 | 368 ms | 1.16 s | 2.24 s | 4.38 s | 12 of 12 | no |
| 1000 VUs | 782 | 842 ms | 2.22 s | 4.68 s | 8.15 s | 12 of 12 | no |

Resource samples during the run (every ~16 s, so 7 to 8 samples per step; the API figure is `ps` CPU for the Node process, where 100% is one core, and `ps` on macOS averages over a short past window so it lags):

| Step | API process CPU (median, max) | API memory (max) | Postgres container CPU (median, max) | Host load average (max, 8 cores) |
|---|---|---|---|---|
| 50 VUs | 38% (max 75%) | 297 MB | 44% (max 55%) | 5.5 |
| 100 VUs | 54% (max 93%) | 440 MB | 89% (max 121%) | 6.8 |
| 250 VUs | 70% (max 95%) | 434 MB | 138% (max 166%) | 10.4 |
| 500 VUs | 99% (max 146%) | 591 MB | 141% (max 158%) | 10.8 |
| 1000 VUs | 103% (max 126%) | 467 MB | 148% (max 181%) | 11.4 |

Memory was never the limit (Postgres stayed near 100 MB; the API stayed under 460 MB).

## Dashboard findings (the two slowest endpoints)

Under load (20 VUs) `GET /dashboard/pm` had p99 366 ms (p50 90 ms) and `GET /dashboard/me` p99 262 ms (p50 66 ms). Under stress they were the worst: p99 7.75 s and 3.03 s. Causes found by reading the code (not yet confirmed with query logs or `EXPLAIN`):

- **`GET /dashboard/pm`: N+1 with sequential awaits.** [dashboard.service.ts:93-96](../../../apps/api/src/modules/dashboard/dashboard.service.ts#L93-L96) loops over every user that has an assignment and awaits `learning.getRoadmap(...)` for each one, one after another. Every roadmap call runs several queries itself, so the cost grows with the number of assigned users. With 4 users it is invisible; with 200 it will not be.
- **`GET /dashboard/pm`: unbounded `findMany` calls.** [dashboard.service.ts:70](../../../apps/api/src/modules/dashboard/dashboard.service.ts#L70) (all course assignments), [:71](../../../apps/api/src/modules/dashboard/dashboard.service.ts#L71) (all attempts), [:72-76](../../../apps/api/src/modules/dashboard/dashboard.service.ts#L72-L76) (all submitted expertise versions), [:77-80](../../../apps/api/src/modules/dashboard/dashboard.service.ts#L77-L80) (all sector snapshots of the workspace), [:83](../../../apps/api/src/modules/dashboard/dashboard.service.ts#L83) (every active user in the workspace, only to read `position`), and [:86-90](../../../apps/api/src/modules/dashboard/dashboard.service.ts#L86-L90) (question sets). None has a `take`, and the work after them is done in memory.
- **`GET /dashboard/me`.** [dashboard.service.ts:166-170](../../../apps/api/src/modules/dashboard/dashboard.service.ts#L166-L170) runs the roadmap, attendance days and lesson-quiz summary together, then [:173-185](../../../apps/api/src/modules/dashboard/dashboard.service.ts#L173-L185) loads all approved question sets and all of the user's attempts and sorts and filters them in memory. At 66 ms p50 it costs about 3.5 times `/learning/roadmap` alone (18 ms), so most of the time is in the extra queries and the in-memory work. The attempts query has no limit.

## Next steps

1. **Rerun load on a larger local dataset** (for example 200 users across 10 teams, with assignments and attempts) before trusting the numbers for production. Use more than two tokens if possible (one per VU group), so the reads are not all for the same user.
2. **Fix the `/dashboard/pm` N+1** (sequential `getRoadmap` per user: batch it or compute progress in one query) **and bound the `findMany` calls** (select only the needed columns, filter by the PM's user ids, add limits or aggregate in the database). Then repeat the load run and compare against this file.
3. **A small production check later at low VU counts** (for example 1 to 5 VUs, a few minutes, read-only, with the owner's approval). Do not run the stress scenario against production.
