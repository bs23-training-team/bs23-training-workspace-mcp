/**
 * Test harness for the latency tests: boots the real Nest modules against the LOCAL perf database
 * (apps/api/prisma/seed/seed-perf.ts) and counts the SQL queries a call runs.
 *
 * Only for tests. Nothing here is imported by production code, and production code has no query logging.
 */
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppModule } from '../../src/app.module.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { DashboardService } from '../../src/modules/dashboard/dashboard.service.js';
import { DirectoryService } from '../../src/modules/directory/directory.service.js';
import { LearningService } from '../../src/modules/learning/learning.service.js';
import { SprintService } from '../../src/modules/sprint/sprint.service.js';
import { CLOCK } from '../../src/modules/sprint/time/clock.port.js';

/** The data's "today" (PERF_BASE_DATE of the seed). The tests freeze the clock here. */
const PERF_NOW = new Date(`${process.env['PERF_BASE_DATE'] ?? '2026-12-07'}T08:00:00Z`);
export const PERF_PM_ID = 'PERFPM';
export const PERF_USER_ID = 'PERF0001';

/** The perf tests run only on bs23_perf at localhost:5433. Anything else is refused. */
export function perfDatabaseUrl(): string | undefined {
  const url = process.env['PERF_DATABASE_URL'];
  if (!url) return undefined;
  const u = new URL(url);
  if (!['localhost', '127.0.0.1'].includes(u.hostname) || u.port !== '5433' || u.pathname !== '/bs23_perf') {
    throw new Error('Refusing to run: PERF_DATABASE_URL must be localhost:5433/bs23_perf.');
  }
  return url;
}

export async function bootPerf(url: string) {
  process.env['DATABASE_URL'] = url;
  let queries = 0;
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
    log: [{ emit: 'event', level: 'query' }],
  });
  client.$on('query', () => {
    queries++;
  });

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue(client)
    .overrideProvider(CLOCK)
    .useValue({ now: () => PERF_NOW })
    .compile();

  const dashboard = moduleRef.get(DashboardService, { strict: false });
  dashboard.now = () => PERF_NOW;
  const workspace = await client.workspace.findUniqueOrThrow({ where: { slug: 'perf' } });
  const workspaceId = workspace.id;

  return {
    workspaceId,
    dashboard,
    sprint: moduleRef.get(SprintService, { strict: false }),
    learning: moduleRef.get(LearningService, { strict: false }),
    directory: moduleRef.get(DirectoryService, { strict: false }),
    /** The number of SQL statements `run` sent to the database. */
    async countQueries<T>(run: () => Promise<T>): Promise<{ result: T; queries: number }> {
      const before = queries;
      const result = await run();
      return { result, queries: queries - before };
    },
    prisma: client,
    async close() {
      await client.$disconnect();
    },
  };
}
