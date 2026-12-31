import { randomUUID } from 'node:crypto';
import type { LeaveStatus, LeaveType } from '../../../../../src/generated/prisma/enums.js';
import type { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { createTestPrisma } from '../../../../support/modules/growth-core/testing/test-db.js';
import { parseDay } from '../../../../../src/modules/growth-core/time/org-time.js';
import { PrismaCalendarSource } from '../../../../../src/modules/growth-core/streak/prisma-calendar-source.js';
import { PrismaSprintSource } from '../../../../../src/modules/growth-core/streak/prisma-sprint-source.js';
import { StreakService } from '../../../../../src/modules/growth-core/streak/streak.service.js';
import { NO_STREAK_MILESTONES } from '../../../../support/modules/growth-core/testing/no-streak-milestones.js';

// Needs the local database (pnpm infra:up, db:deploy, db:seed). Run: pnpm --filter api test:e2e
// Own temporary workspaces and users, removed afterwards. The leave and holiday rows are written
// here as the attendance module would store them. Calendar used (Dhaka weekend = Fri + Sat):
//   Sun 15  Mon 16  Tue 17  Wed 18  Thu 19  (Nov 2026)

const d = (n: string) => `2026-11-${n}`;

describe('PrismaCalendarSource (database)', () => {
  const tag = randomUUID().slice(0, 8);
  const USER = `TCAL${tag}`;
  const OTHER = `TCAO${tag}`;
  let prisma: PrismaService;
  let workspaceId: string;
  let elsewhereId: string;
  const source = new PrismaCalendarSource();

  const makeUser = (userId: string) =>
    prisma.user.create({
      data: {
        userId,
        workspaceId,
        email: `${userId.toLowerCase()}@calendar-source-test.invalid`,
        name: 'Calendar source test user',
        resource: 'TRAINEE',
        pmId: 'PM001',
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: parseDay('2026-01-01'),
      },
    });
  const leave = (userId: string, from: string, to: string, status: LeaveStatus = 'APPROVED', type: LeaveType = 'ANNUAL') =>
    prisma.leaveRequest.create({
      data: { workspaceId, userId, startDate: parseDay(d(from)), endDate: parseDay(d(to)), type, reason: 'test', status },
    });
  const holiday = (n: string, inWorkspace = workspaceId) =>
    prisma.publicHoliday.create({
      data: { workspaceId: inWorkspace, date: parseDay(d(n)), name: 'Test holiday', syncedAt: new Date() },
    });
  const frozen = async () => [...(await source.frozenDays(prisma, USER, workspaceId))].sort();

  const clear = async () => {
    const ours = { workspaceId: { in: [workspaceId, elsewhereId] } };
    await prisma.leaveRequest.deleteMany({ where: ours });
    await prisma.publicHoliday.deleteMany({ where: ours });
    await prisma.sprintSubmission.deleteMany({ where: ours });
    await prisma.streak.deleteMany({ where: ours });
  };

  beforeAll(async () => {
    prisma = createTestPrisma();
    workspaceId = (await prisma.workspace.create({ data: { name: 'Calendar source test', slug: `t-calendar-${tag}` } })).id;
    elsewhereId = (await prisma.workspace.create({ data: { name: 'Calendar source other', slug: `t-calendar-o-${tag}` } })).id;
    await makeUser(USER);
    await makeUser(OTHER);
  });

  afterEach(clear);

  afterAll(async () => {
    await clear();
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceId, elsewhereId] } } });
    await prisma.$disconnect();
  });

  it('returns every day of an approved leave, both ends included, of any leave type', async () => {
    await leave(USER, '15', '17', 'APPROVED', 'PERSONAL');
    await leave(USER, '19', '19', 'APPROVED', 'OTHER_APPROVED');
    expect(await frozen()).toEqual([d('15'), d('16'), d('17'), d('19')]);
  });

  it("ignores pending and declined leave, and another user's leave", async () => {
    await leave(USER, '15', '15', 'PENDING');
    await leave(USER, '16', '16', 'DECLINED');
    await leave(OTHER, '17', '17');
    expect(await frozen()).toEqual([]);
  });

  it('returns the public holidays of the workspace only, once even when a leave covers one', async () => {
    await holiday('17');
    await holiday('18', elsewhereId);
    await leave(USER, '16', '17');
    expect(await frozen()).toEqual([d('16'), d('17')]);
  });

  it('keeps a streak across a leave day and a holiday', async () => {
    for (const n of ['15', '16', '19']) {
      await prisma.sprintSubmission.create({
        data: { workspaceId, userId: USER, date: parseDay(d(n)), submittedAt: new Date(`${d(n)}T03:00:00Z`), onTime: true },
      });
    }
    await leave(USER, '17', '17');
    await holiday('18');
    const streaks = new StreakService(prisma, new PrismaSprintSource(), source, { now: () => new Date(`${d('19')}T06:00:00Z`) }, NO_STREAK_MILESTONES);
    expect(await streaks.recalc(workspaceId, USER)).toMatchObject({ current: 3, longest: 3 });
  });
});
