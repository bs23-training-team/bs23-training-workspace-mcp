// Shared helpers for the k6 load tests. Local only: see README.md.
import http from 'k6/http';
import { check, group, sleep } from 'k6';

export const BASE_URL = __ENV.BASE_URL || 'http://host.docker.internal:4000';

// Seed accounts (prisma/seed/seed.ts defaults). Override through env for another local database.
const TRAINEE_ID = __ENV.TRAINEE_ID || 'BS23001';
const PM_EMAIL = __ENV.PM_EMAIL || 'pm001@bs23.test';
const PASSWORD = __ENV.SEED_PASSWORD || 'Password123!';

// Refuse anything that is not this machine, so the test can never hit Render, Vercel or Neon.
const LOCAL = /^https?:\/\/(host\.docker\.internal|localhost|127\.0\.0\.1)(:\d+)?$/;
export function assertLocal() {
  if (!LOCAL.test(BASE_URL)) {
    throw new Error(`Refusing to run: BASE_URL "${BASE_URL}" is not local. Use http://host.docker.internal:4000.`);
  }
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export function login(identifier, password = PASSWORD) {
  const res = http.post(`${BASE_URL}/auth/login`, JSON.stringify({ identifier, password, rememberMe: false }), {
    headers: JSON_HEADERS,
    tags: { name: 'POST /auth/login (setup)' },
  });
  if (res.status !== 200) throw new Error(`Login for ${identifier} failed with ${res.status}: ${res.body}`);
  return res.json('accessToken');
}

export function authed(token, name) {
  return { headers: { Authorization: `Bearer ${token}` }, tags: { name } };
}

function today() {
  // Dhaka calendar day (UTC+6), the organisation's "today".
  return new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Runs once: signs in the seeded trainee and PM, and finds the PM's team and one sprint week. Never signs in again. */
export function setupData() {
  assertLocal();
  const traineeToken = login(TRAINEE_ID);
  const pmToken = login(PM_EMAIL);

  let teamId = null;
  let weekId = null;
  const teams = http.get(`${BASE_URL}/directory/teams`, authed(pmToken, 'GET /directory/teams (setup)'));
  if (teams.status === 200) {
    const first = (teams.json('items') || [])[0];
    teamId = first ? first.id : null;
  }
  if (teamId) {
    const weeks = http.get(`${BASE_URL}/pm/sprint/weeks?teamId=${teamId}`, authed(pmToken, 'GET /pm/sprint/weeks (setup)'));
    if (weeks.status === 200) {
      const w = (weeks.json() || [])[0];
      weekId = w ? w.id : null;
    }
  }
  return { traineeToken, pmToken, teamId, weekId };
}

function get(path, token, name) {
  const res = http.get(`${BASE_URL}${path}`, authed(token, name));
  check(res, { [`${name} is 200`]: (r) => r.status === 200 });
  return res;
}

function traineeReads(data) {
  group('trainee reads', () => {
      get('/health/live', data.traineeToken, 'GET /health/live');
      get('/dashboard/me', data.traineeToken, 'GET /dashboard/me');
      get('/sprint/summary', data.traineeToken, 'GET /sprint/summary');
      get('/sprint/history?limit=20', data.traineeToken, 'GET /sprint/history');
      get('/notifications', data.traineeToken, 'GET /notifications');
      get('/notifications/unread-count', data.traineeToken, 'GET /notifications/unread-count');
    });
}

function pmReads(data) {
  group('PM reads', () => {
      get('/dashboard/pm', data.pmToken, 'GET /dashboard/pm');
      get('/directory/users?page=1&pageSize=20', data.pmToken, 'GET /directory/users');
      get('/notifications/unread-count', data.pmToken, 'GET /notifications/unread-count (pm)');
      if (data.teamId) {
        get(`/pm/sprint/weeks?teamId=${data.teamId}`, data.pmToken, 'GET /pm/sprint/weeks');
        get(`/pm/sprint/reports?type=weekly&date=${today()}&teamId=${data.teamId}`, data.pmToken, 'GET /pm/sprint/reports');
      }
      if (data.weekId) get(`/pm/sprint/weeks/${data.weekId}/sheet`, data.pmToken, 'GET /pm/sprint/weeks/:id/sheet');
    });
}

/** One iteration. About 70% of the VUs act as the trainee, 30% as the PM. Each iteration ends with a 1 s sleep. */
export function iteration(data) {
  if (__VU % 10 < 7) traineeReads(data);
  else pmReads(data);
  sleep(1);
}

/** Smoke only: one VU does both journeys so every endpoint is touched. */
export function iterationBoth(data) {
  traineeReads(data);
  pmReads(data);
  sleep(1);
}

export const ENDPOINTS = [
  'GET /health/live',
  'GET /dashboard/me',
  'GET /sprint/summary',
  'GET /sprint/history',
  'GET /notifications',
  'GET /notifications/unread-count',
  'GET /dashboard/pm',
  'GET /directory/users',
  'GET /notifications/unread-count (pm)',
  'GET /pm/sprint/weeks',
  'GET /pm/sprint/reports',
  'GET /pm/sprint/weeks/:id/sheet',
];

/** A p(99)<500 ms threshold for every tagged endpoint. */
export function perEndpointThresholds() {
  const t = {};
  for (const name of ENDPOINTS) t[`http_req_duration{name:${name}}`] = ['p(99)<500'];
  return t;
}

export const LOAD_THRESHOLDS = {
  http_req_duration: ['p(50)<100', 'p(90)<200', 'p(99)<500'],
  http_req_failed: ['rate<0.001'],
  ...perEndpointThresholds(),
};
