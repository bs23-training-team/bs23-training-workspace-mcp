import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { FakeCalendarSource } from '../../../../support/modules/growth-core/testing/fake-calendar-source.js';
import { createTestPrisma } from '../../../../support/modules/growth-core/testing/test-db.js';
import { parseDay } from '../../../../../src/modules/growth-core/time/org-time.js';
import { PrismaSprintSource } from '../../../../../src/modules/growth-core/streak/prisma-sprint-source.js';
import { StreakService } from '../../../../../src/modules/growth-core/streak/streak.service.js';
import { NO_STREAK_MILESTONES } from '../../../../support/modules/growth-core/testing/no-streak-milestones.js';

// Needs the local database (pnpm infra:up, db:deploy). Run: pnpm --filter api test:e2e
// Own temporary workspace and users, removed afterwards. The sprint rows are written here as the
// sprint module would store them. Calendar used (Dhaka weekend = Fri + Sat):
//   Sun 15  Mon 16  Tue 17  Wed 18  Thu 19  (Nov 2026)

const d = (n: string) => `2026-11-${n}`;

describe('PrismaSprintSource (database)', () => {
  const tag = randomUUID().slice(0, 8);
  const USER = `TSPS${tag}`;
  const OTHER = `TSPO${tag}`;
  let prisma: PrismaService;
  let workspaceId: string;
  const source = new PrismaSprintSource();

  const makeUser = (userId: string) =>
    prisma.user.create({
      data: {
        userId,
        workspaceId,
        email: `${userId.toLowerCase()}@sprint-source-test.invalid`,
        name: 'Sprint source test user',
        resource: 'TRAINEE',
        pmId: 'PM001',
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: parseDay('2026-01-01'),
      },
    });
  const submit = (userId: string, n: string, onTime = true) =>
    prisma.sprintSubmission.create({
      data: { workspaceId, userId, date: parseDay(d(n)), submittedAt: new Date(`${d(n)}T03:00:00Z`), onTime },
    });

  beforeAll(async () => {
    prisma = createTestPrisma();
    workspaceId = (await prisma.workspace.create({ data: { name: 'Sprint source test', slug: `t-sprint-src-${tag}` } })).id;
    await makeUser(USER);
    await makeUser(OTHER);
  });

  afterEach(async () => {
    await prisma.sprintSubmission.deleteMany({ where: { workspaceId } });
    await prisma.streak.deleteMany({ where: { workspaceId } });
  });

  afterAll(async () => {
    await prisma.sprintSubmission.deleteMany({ where: { workspaceId } });
    await prisma.streak.deleteMany({ where: { workspaceId } });
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  it("returns the user's own submissions, oldest first, with the day and the on-time flag as stored", async () => {
    await submit(USER, '18', false);
    await submit(USER, '16');
    await submit(OTHER, '17');
    expect(await source.submissionsOf(prisma, USER)).toEqual([
      { day: d('16'), onTime: true },
      { day: d('18'), onTime: false },
    ]);
  });

  it('returns nothing for a user with no submission', async () => {
    await submit(OTHER, '17');
    expect(await source.submissionsOf(prisma, USER)).toEqual([]);
  });

  it('feeds the streak: the daily streak counts on-time submissions only, so a late day breaks it', async () => {
    await submit(USER, '16');
    await submit(USER, '17');
    await submit(USER, '18', false);
    await submit(USER, '19');
    const streaks = new StreakService(prisma, source, new FakeCalendarSource(), { now: () => new Date(`${d('19')}T06:00:00Z`) }, NO_STREAK_MILESTONES);

    expect(await streaks.recalc(workspaceId, USER)).toMatchObject({ current: 1, longest: 2, lastSubmissionDate: d('19') });
    expect(await prisma.streak.findUnique({ where: { userId: USER } })).toMatchObject({ current: 1, longest: 2 });
    const { any } = await streaks.measure(workspaceId, USER, d('19'), prisma);
    expect(any).toMatchObject({ current: 4, longest: 4 }); // still read by the sprint streak badge
  });
});
