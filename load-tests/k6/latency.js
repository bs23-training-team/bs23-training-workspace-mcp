// Latency check of the five endpoints that miss the 50 ms p99 goal (the sixth, GET /learning/roadmap, was removed). Local only, light steady load,
// so the numbers are the cost of one request, not of a saturated laptop.
//
// Needs the perf database (apps/api/prisma/seed/seed-perf.ts) and the API started on it. Run:
//   docker run --rm -i -v "$PWD/load-tests/k6:/scripts" -e BASE_URL=http://host.docker.internal:4100 \
//     -e PERF_MEMBER_PASSWORD=<value> -e PERF_PM_PASSWORD=<value> ... see README.md
import http from 'k6/http';
import { check, sleep } from 'k6';
import { BASE_URL, assertLocal, login, authed } from './lib.js';

const MEMBER = __ENV.TRAINEE_ID || 'PERF0001';
const PM = __ENV.PM_EMAIL || 'perfpm@perf.test';
const MEMBER_PASSWORD = __ENV.PERF_MEMBER_PASSWORD;
const PM_PASSWORD = __ENV.PERF_PM_PASSWORD;

const NAMES = [
  'GET /dashboard/pm',
  'GET /dashboard/me',
  'GET /sprint/history',
  'GET /sprint/summary',
  'GET /directory/users',
];

const thresholds = {};
for (const name of NAMES) thresholds[`http_req_duration{name:${name}}`] = ['p(99)<50'];
thresholds.http_req_failed = ['rate<0.001'];

export const options = {
  vus: Number(__ENV.VUS || 5),
  duration: __ENV.DURATION || '60s',
  thresholds,
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  assertLocal();
  if (!MEMBER_PASSWORD || !PM_PASSWORD) throw new Error('Set PERF_MEMBER_PASSWORD and PERF_PM_PASSWORD (the values the perf seed was run with).');
  return {
    memberToken: login(MEMBER, MEMBER_PASSWORD),
    pmToken: login(PM, PM_PASSWORD),
  };
}

function read(path, token, name) {
  const res = http.get(`${BASE_URL}${path}`, authed(token, name));
  check(res, { [`${name} is 200`]: (r) => r.status === 200 });
}

export default function (data) {
  read('/dashboard/pm', data.pmToken, 'GET /dashboard/pm');
  read('/directory/users?page=1&pageSize=20', data.pmToken, 'GET /directory/users');
  read('/dashboard/me', data.memberToken, 'GET /dashboard/me');
  read('/sprint/summary', data.memberToken, 'GET /sprint/summary');
  read('/sprint/history?limit=20', data.memberToken, 'GET /sprint/history');
  sleep(0.1);
}
