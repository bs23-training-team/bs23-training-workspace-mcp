# k6 load tests (local only)

Read-only load tests for the API: `/health/live`, trainee reads (dashboard, sprint summary and history, notifications) and PM reads (directory list, sprint weeks, sheet and reports, PM dashboard). Not in scope: AI generation, writes, learning quiz and assignment routes, repeated logins.

**Run these only against your own machine.** `lib.js` refuses any `BASE_URL` that is not `host.docker.internal`, `localhost` or `127.0.0.1`. Never point them at Render, Vercel or Neon.

## Prepare

1. Local Postgres running and seeded (`pnpm db:seed`, local database only). Sign-in uses the seed accounts: trainee `BS23001`, PM `pm001@bs23.test`, with the seed password (override with `TRAINEE_ID`, `PM_EMAIL`, `SEED_PASSWORD`).
2. Build and start the API in its own terminal (Node 26):
   ```bash
   pnpm exec turbo run build --filter=api
   cd apps/api && node dist/main
   ```
   It listens on port 4000. Use a production-like build, not `pnpm dev`, so the numbers mean something.

## Run (Docker image `grafana/k6`)

Run from the repository root. `results/` is gitignored.

```bash
mkdir -p load-tests/k6/results

# smoke: 1 VU, 1 minute, both journeys
docker run --rm -i -v "$PWD/load-tests/k6:/scripts" \
  -e BASE_URL=http://host.docker.internal:4000 \
  -e K6_WEB_DASHBOARD=true -e K6_WEB_DASHBOARD_EXPORT=/scripts/results/smoke.html \
  grafana/k6 run --summary-export=/scripts/results/smoke-summary.json /scripts/smoke.js

# load: ramp to 20 VUs (1m), hold (3m), ramp down (30s)
docker run --rm -i -v "$PWD/load-tests/k6:/scripts" \
  -e BASE_URL=http://host.docker.internal:4000 \
  -e K6_WEB_DASHBOARD=true -e K6_WEB_DASHBOARD_EXPORT=/scripts/results/load.html \
  grafana/k6 run --summary-export=/scripts/results/load-summary.json /scripts/load.js

# stress: 50, 100, 250, 500, 1000 VUs, 2 minutes each (about 10 minutes). It aborts at 5% failures.
docker run --rm -i -v "$PWD/load-tests/k6:/scripts" \
  -e BASE_URL=http://host.docker.internal:4000 \
  -e K6_WEB_DASHBOARD=true -e K6_WEB_DASHBOARD_EXPORT=/scripts/results/stress.html \
  grafana/k6 run --summary-export=/scripts/results/stress-summary.json /scripts/stress.js
```

Outputs: an HTML report (`results/<run>.html`) and a summary JSON (`results/<run>-summary.json`).

## What it does

- `setup()` signs in once as the trainee and once as the PM, finds the PM's first team and its first sprint week, and returns the tokens. VUs reuse them; nobody signs in again. The access token lives 15 minutes, so a run must stay under that (stress is about 10 minutes).
- About 70% of the VUs act as the trainee, 30% as the PM (`__VU % 10`). Smoke is one VU doing both.
- Every iteration ends with `sleep(1)`.
- Every request has a `name` tag. Thresholds:
  - overall: `http_req_duration` p(50)<100, p(90)<200, p(99)<500 (ms); `http_req_failed` rate<0.001
  - per endpoint: p(99)<500 ms
  - stress only: aborts when `http_req_failed` reaches 5%, and does not apply the strict p(50)/p(90) limits

## Notes

- 1000 VUs from Docker on a laptop can be limited by the laptop, not the API. Watch CPU while it runs.
- If the seeded PM has no sprint week, the sheet endpoint is skipped (`weekId` is null).

## Latency check on the perf database (`latency.js`)

A light steady run (5 VUs, 60 s) of the five endpoints of the latency work. It needs the local `bs23_perf`
database, seeded with `pnpm --filter api db:seed:perf` (refuses any other database), and the API started on it
(port 4100, `ATTENDANCE_DUMMY_BOOT=false`). The seed needs `PERF_PM_PASSWORD` and `PERF_MEMBER_PASSWORD` (any local-only
values you choose; the seed stops without them). Use the same two values for k6.
Numbers and method: [docs/test-reports/load/LATENCY.md](../../docs/test-reports/load/LATENCY.md). The first load test results are in [docs/test-reports/load/RESULTS.md](../../docs/test-reports/load/RESULTS.md).

```bash
docker run --rm -i -v "$PWD/load-tests/k6:/scripts" \
  -e BASE_URL=http://host.docker.internal:4100 -e TRAINEE_ID=PERF0001 -e PM_EMAIL=perfpm@perf.test \
  -e PERF_MEMBER_PASSWORD=<your value> -e PERF_PM_PASSWORD=<your value> \
  grafana/k6 run --summary-export=/scripts/results/latency.json /scripts/latency.js
```
