/**
 * Latency work, six endpoints: (1) the response body must stay the same, (2) the number of SQL queries
 * (counted in test code only). Both live in ONE file on purpose: the query test creates temporary users, and
 * files run in parallel, so a second file would change the directory list under the first.
 *
 * Characterization of the six endpoints of the latency work: the full response body must stay the same
 * while the queries behind it are rewritten. The fixtures in test/support/fixtures/latency were captured from the
 * code BEFORE the rewrite.
 *
 * NOT RUN BY DEFAULT. Needs the local perf database, seeded by prisma/seed/seed-perf.ts:
 *   PERF_DATABASE_URL=postgresql://<user>:<pass>@localhost:5433/bs23_perf pnpm --filter api test:e2e latency
 * Capture or refresh the fixtures: add UPDATE_LATENCY_FIXTURES=1 (only on code you trust).
 *
 * The services are called directly (the controllers only pass the caller and the query through), and the
 * clock is frozen at the seed's base date, so the answers are the same on every day.
 *
 * Order: every list below is ordered by the service itself (name and id, date, assignment time, score).
 * No fixture is compared as a set; if that changes, say so in the test.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootPerf, perfDatabaseUrl, PERF_PM_ID, PERF_USER_ID } from '../support/perf-harness.js';

const url = perfDatabaseUrl();
const suite = url ? describe : describe.skip;
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'support', 'fixtures', 'latency');
const update = process.env['UPDATE_LATENCY_FIXTURES'] === '1';

const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

function expectFixture(name: string, actual: unknown): void {
  const file = join(dir, `${name}.json`);
  if (update) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, `${JSON.stringify(plain(actual), null, 2)}\n`);
    return;
  }
  expect(plain(actual)).toEqual(JSON.parse(readFileSync(file, 'utf8')));
}

suite('latency endpoints keep their response body', () => {
  let h: Awaited<ReturnType<typeof bootPerf>>;

  beforeAll(async () => {
    h = await bootPerf(url!);
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  const pm = () => ({ pmId: PERF_PM_ID, workspaceId: h.workspaceId });
  const user = () => ({ userId: PERF_USER_ID, workspaceId: h.workspaceId });

  it('GET /dashboard/pm', async () => {
    expectFixture('dashboard-pm', await h.dashboard.pmDashboard(pm()));
  }, 60_000);

  it('GET /dashboard/me', async () => {
    expectFixture('dashboard-me', await h.dashboard.traineeDashboard(user()));
  });

  it('GET /sprint/summary', async () => {
    expectFixture('sprint-summary', await h.sprint.getSummary({ role: 'USER', ...user() }));
  });

  it('GET /sprint/history (first page, then the next page)', async () => {
    const first = await h.sprint.getHistory({ role: 'USER', ...user() }, { limit: 20 });
    expectFixture('sprint-history-page1', first);
    const cursor = first.meta.nextCursor ?? undefined;
    expectFixture('sprint-history-page2', await h.sprint.getHistory({ role: 'USER', ...user() }, { limit: 20, cursor }));
  });

  it('LearningService.getRoadmap (dashboard)', async () => {
    expectFixture('learning-roadmap', await h.learning.getRoadmap({ role: 'USER', ...user() }));
  });

  it('GET /directory/users (page 1, a search, a filter)', async () => {
    expectFixture('directory-users-page1', await h.directory.listUsers(pm(), { page: 1, pageSize: 20 }));
    expectFixture('directory-users-search', await h.directory.listUsers(pm(), { q: 'user 01', page: 1, pageSize: 20 }));
    expectFixture(
      'directory-users-filter',
      await h.directory.listUsers(pm(), { position: 'BACKEND', resource: 'TRAINEE', skill: 'React', page: 2, pageSize: 10 }),
    );
  });
});

// Query counts. Set QUERY_COUNTS_OUT=<file> to write the counts as JSON (used for docs/test-reports/load/LATENCY.md).
suite('queries per request', () => {
  let h: Awaited<ReturnType<typeof bootPerf>>;

  beforeAll(async () => {
    h = await bootPerf(url!);
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it('counts the queries of the six endpoints', async () => {
    const pm = { pmId: PERF_PM_ID, workspaceId: h.workspaceId };
    const user = { userId: PERF_USER_ID, workspaceId: h.workspaceId };
    const counts: Record<string, number> = {
      'GET /dashboard/pm': (await h.countQueries(() => h.dashboard.pmDashboard(pm))).queries,
      'GET /dashboard/me': (await h.countQueries(() => h.dashboard.traineeDashboard(user))).queries,
      'GET /sprint/history': (await h.countQueries(() => h.sprint.getHistory({ role: 'USER', ...user }, { limit: 20 }))).queries,
      'GET /sprint/summary': (await h.countQueries(() => h.sprint.getSummary({ role: 'USER', ...user }))).queries,
      'LearningService.getRoadmap (dashboard)': (await h.countQueries(() => h.learning.getRoadmap({ role: 'USER', ...user }))).queries,
      'GET /directory/users': (await h.countQueries(() => h.directory.listUsers(pm, { page: 1, pageSize: 20 }))).queries,
    };
    console.log('QUERY COUNTS', JSON.stringify(counts));
    if (process.env['QUERY_COUNTS_OUT']) writeFileSync(process.env['QUERY_COUNTS_OUT'], `${JSON.stringify(counts, null, 2)}\n`);
    for (const count of Object.values(counts)) expect(count).toBeGreaterThan(0);
    // The roadmap reads all its courses at once, so its count does not depend on how many courses there are.
    expect(counts['LearningService.getRoadmap (dashboard)']).toBeLessThanOrEqual(8);
    expect(counts['GET /dashboard/me']).toBeLessThanOrEqual(20);
  }, 60_000);

  it('runs the same number of queries on the PM dashboard for 10 and for 100 users', async () => {
    const tmpPm = 'PERFTMP';
    const workspaceId = h.workspaceId;
    const cleanup = async () => {
      await h.prisma.courseAssignment.deleteMany({ where: { workspaceId, assignedById: tmpPm } });
      await h.prisma.user.deleteMany({ where: { workspaceId, pmId: tmpPm } });
      await h.prisma.pm.deleteMany({ where: { pmId: tmpPm } });
    };
    const courseIds = (await h.prisma.course.findMany({ where: { workspaceId }, orderBy: { slug: 'asc' }, take: 4, select: { id: true } })).map((c) => c.id);
    const addUsers = async (from: number, to: number) => {
      const numbers = Array.from({ length: to - from }, (_, k) => from + k);
      await h.prisma.user.createMany({
        data: numbers.map((n) => ({
          userId: `PERFTMP${String(n).padStart(4, '0')}`,
          workspaceId,
          email: `perftmp${n}@perf.test`,
          name: `Tmp User ${n}`,
          resource: 'TRAINEE' as const,
          pmId: tmpPm,
          position: 'BACKEND' as const,
          attendanceMode: 'ONLINE' as const,
          onboardDate: new Date('2026-08-01T00:00:00Z'),
        })),
      });
      await h.prisma.courseAssignment.createMany({
        data: numbers.flatMap((n) =>
          courseIds.map((courseId) => ({
            workspaceId,
            courseId,
            userId: `PERFTMP${String(n).padStart(4, '0')}`,
            assignedById: tmpPm,
          })),
        ),
      });
    };

    await cleanup();
    try {
      await h.prisma.pm.create({ data: { pmId: tmpPm, workspaceId, name: 'Tmp PM', email: 'perftmp@perf.test', emailVerified: true } });
      await addUsers(1, 11);
      const small = await h.countQueries(() => h.dashboard.pmDashboard({ pmId: tmpPm, workspaceId }));
      await addUsers(11, 101);
      const large = await h.countQueries(() => h.dashboard.pmDashboard({ pmId: tmpPm, workspaceId }));

      expect(large.result.users.total).toBe(100);
      expect(small.result.users.total).toBe(10);
      console.log('PM DASHBOARD QUERIES', small.queries, '(10 users)', large.queries, '(100 users)');
      expect(large.queries).toBe(small.queries);
      expect(large.queries).toBeLessThan(40);
    } finally {
      await cleanup();
    }
  }, 120_000);
});
