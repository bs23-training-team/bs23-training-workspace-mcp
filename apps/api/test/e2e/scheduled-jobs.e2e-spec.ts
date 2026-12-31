/**
 * The scheduled jobs are wired into the real Nest module graph, against REAL PostgreSQL: with SCHEDULED_JOBS on, the four jobs
 * are registered with their cron times and a timer each, and closing the application stops every timer; with SCHEDULED_JOBS=off
 * nothing is registered.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { ScheduledJobsModule } from '../../src/scheduler/scheduled-jobs.module.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('Scheduled jobs e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('scheduled jobs in the Nest module graph, against PostgreSQL', () => {
  async function start(env: Record<string, string>) {
    const config = new ConfigService({
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
      JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000',
      MAIL_PROVIDER: 'console',
      ...env,
    });
    const prisma = new PrismaService(config);
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, ScheduledJobsModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    const app: INestApplication = module.createNestApplication({ logger: false });
    await app.init();
    return { app, prisma, registry: app.get(SchedulerRegistry) };
  }

  it('registers the four jobs with their times and stops them when the application closes', async () => {
    const { app, prisma, registry } = await start({
      SCHEDULED_JOBS: 'on',
      // Far from now, so no job fires while this test runs.
      ASSESSMENT_SWEEP_CRON: '0 0 1 1 *',
    });
    try {
      const jobs = registry.getCronJobs();
      expect([...jobs.keys()].sort()).toEqual([
        'Archive departed users',
        'Assessment deadline sweep',
        'Auth rate-limit cleanup',
        'Nightly streak and badge check',
      ]);
      for (const job of jobs.values()) expect(job.isActive).toBe(true);
      expect(jobs.get('Assessment deadline sweep')!.cronTime.source).toBe('0 0 1 1 *');
      expect(jobs.get('Archive departed users')!.cronTime.source).toBe('5 0 * * *');
      expect(jobs.get('Archive departed users')!.cronTime.timeZone).toBe('Asia/Dhaka');
      expect(jobs.get('Nightly streak and badge check')!.cronTime.source).toBe('10 0 * * *');
      expect(jobs.get('Nightly streak and badge check')!.cronTime.timeZone).toBe('Asia/Dhaka');
      expect(jobs.get('Auth rate-limit cleanup')!.cronTime.source).toBe('20 0 * * *');
      expect(jobs.get('Auth rate-limit cleanup')!.cronTime.timeZone).toBe('Asia/Dhaka');
      const list = [...jobs.values()];
      await app.close();
      for (const job of list) expect(job.isActive).toBe(false);
    } finally {
      await prisma.$disconnect();
    }
  }, 30_000);

  it('registers nothing when SCHEDULED_JOBS is off', async () => {
    const { app, prisma, registry } = await start({ SCHEDULED_JOBS: 'off' });
    try {
      expect(registry.getCronJobs().size).toBe(0);
    } finally {
      await app.close();
      await prisma.$disconnect();
    }
  }, 30_000);
});
