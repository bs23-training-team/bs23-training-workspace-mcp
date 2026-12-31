import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { FakeCalendarSource } from '../../../../support/modules/growth-core/testing/fake-calendar-source.js';
import { FakeSprintSource } from '../../../../support/modules/growth-core/testing/fake-sprint-source.js';
import { NO_STREAK_MILESTONES } from '../../../../support/modules/growth-core/testing/no-streak-milestones.js';
import { createTestPrisma } from '../../../../support/modules/growth-core/testing/test-db.js';
import { testReward } from '../../../../support/modules/growth-core/testing/test-reward.js';
import { parseDay } from '../../../../../src/modules/growth-core/time/org-time.js';
import { StreakService } from '../../../../../src/modules/growth-core/streak/streak.service.js';

// Needs the local database (pnpm infra:up, db:deploy). Run: pnpm --filter api test:e2e
// Own temporary workspace and users (never the seeded ones): the nightly refresh touches every
// active user of the workspace it is given. Calendar used (Dhaka weekend = Fri + Sat):
//   Sun 15  Mon 16  Tue 17  Wed 18  Thu 19  Fri 20  Sat 21  Sun 22  Mon 23  (Nov 2026)

const d = (n: string) => `2026-11-${n}`;
const sub = (n: string, onTime = true) => ({ day: d(n), onTime });

describe('StreakService (database)', () => {
  const tag = randomUUID().slice(0, 8);
  const USER = `TSTR${tag}`;
  const OTHER = `TSTO${tag}`;
  let prisma: PrismaService;
  let sprints: FakeSprintSource;
  let calendar: FakeCalendarSource;
  let streaks: StreakService;
  let workspaceId: string;
  let now = new Date('2026-11-19T06:00:00Z'); // Thu 19, noon in Dhaka

  const row = () => prisma.streak.findUnique({ where: { userId: USER } });
  const makeUser = (userId: string, pmId: string) =>
    prisma.user.create({
      data: {
        userId,
        workspaceId,
        email: `${userId.toLowerCase()}@streak-test.invalid`,
        name: 'Streak test user',
        resource: 'TRAINEE',
        pmId,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: parseDay('2026-01-01'),
      },
    });
  const freeze = (date: string, reason = 'Approved leave', pmId = 'PM001', userId = USER) =>
    streaks.grantFreeze({ workspaceId, pmId, userId, date, source: 'LEAVE', reason });

  beforeAll(async () => {
    prisma = createTestPrisma();
    workspaceId = (await prisma.workspace.create({ data: { name: 'Streak test', slug: `t-streak-${tag}` } })).id;
    await makeUser(USER, 'PM001');
    await makeUser(OTHER, 'PM001');
  });

  beforeEach(() => {
    sprints = new FakeSprintSource();
    calendar = new FakeCalendarSource();
    now = new Date('2026-11-19T06:00:00Z');
    streaks = new StreakService(prisma, sprints, calendar, { now: () => now }, testReward(prisma));
  });

  afterEach(async () => {
    await prisma.xpEvent.deleteMany({ where: { workspaceId } });
    await prisma.streakFreeze.deleteMany({ where: { workspaceId } });
    await prisma.streak.deleteMany({ where: { workspaceId } });
  });

  afterAll(async () => {
    await prisma.xpEvent.deleteMany({ where: { workspaceId } });
    await prisma.xpRule.deleteMany({ where: { workspaceId } });
    await prisma.streakFreeze.deleteMany({ where: { workspaceId } });
    await prisma.streak.deleteMany({ where: { workspaceId } });
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  describe('recalc (the cache row)', () => {
    it('saves current, longest and the last submission date', async () => {
      sprints.set(USER, [sub('15'), sub('16'), sub('18'), sub('19')]); // Tue 17 missed
      const result = await streaks.recalc(workspaceId, USER);
      expect(result).toMatchObject({ current: 2, longest: 2, lastSubmissionDate: d('19') });
      const saved = await row();
      expect(saved).toMatchObject({ current: 2, longest: 2 });
      expect(saved?.lastSubmissionDate?.toISOString().slice(0, 10)).toBe(d('19'));
    });

    it('is a cache: recalculating again changes nothing and keeps one row', async () => {
      sprints.set(USER, [sub('18'), sub('19')]);
      await streaks.recalc(workspaceId, USER);
      const first = await row();
      await streaks.recalc(workspaceId, USER);
      expect(await prisma.streak.count({ where: { userId: USER } })).toBe(1);
      expect(await row()).toMatchObject({ current: first?.current, longest: first?.longest });
    });

    it('keeps one row when 6 recalculations run at once', async () => {
      sprints.set(USER, [sub('18'), sub('19')]);
      await Promise.all(Array.from({ length: 6 }, () => streaks.recalc(workspaceId, USER)));
      expect(await prisma.streak.count({ where: { userId: USER } })).toBe(1);
      expect(await row()).toMatchObject({ current: 2 });
    });

    it('lets leave and holidays from the calendar keep the streak, but not pending leave (not in the set)', async () => {
      sprints.set(USER, [sub('16'), sub('18'), sub('19')]);
      expect((await streaks.recalc(workspaceId, USER)).current).toBe(2); // Tue 17 missed, nothing frozen
      calendar.setFrozenDays(USER, [d('17')]); // approved leave
      expect((await streaks.recalc(workspaceId, USER)).current).toBe(3);
    });

    it('does not count a late sprint: it adds nothing today and breaks the run the next day', async () => {
      sprints.set(USER, [sub('17'), sub('18'), sub('19', false)]);
      expect((await streaks.recalc(workspaceId, USER, d('19'))).current).toBe(2); // today is not over
      expect((await streaks.recalc(workspaceId, USER, d('22'))).current).toBe(0); // Thu 19 counts as missed
    });
  });

  describe('streak milestone XP', () => {
    // Ten working days in a row: Sun 15 to Thu 19 and Sun 22 to Thu 26 (Fri and Sat are the weekend).
    const TEN = ['15', '16', '17', '18', '19', '22', '23', '24', '25', '26'];
    const milestones = () => prisma.xpEvent.findMany({ where: { userId: USER, source: 'STREAK_MILESTONE' }, orderBy: { occurredOn: 'asc' } });

    it('pays 25 XP at 5 working days and again at 10, each once, AWARDED at once', async () => {
      sprints.set(USER, TEN.map((n) => sub(n)));
      await streaks.recalc(workspaceId, USER, d('18'));
      expect(await milestones()).toHaveLength(0); // 4 days: not yet
      await streaks.recalc(workspaceId, USER, d('19'));
      expect((await milestones()).map((e) => [e.amount, e.status, e.key])).toEqual([[25, 'AWARDED', `streak:${USER}:${d('15')}:5`]]);
      await streaks.recalc(workspaceId, USER, d('26'));
      expect((await milestones()).map((e) => [e.amount, e.status, e.key])).toEqual([
        [25, 'AWARDED', `streak:${USER}:${d('15')}:5`],
        [25, 'AWARDED', `streak:${USER}:${d('15')}:10`],
      ]);
    });

    it('pays nothing more when the same streak is recomputed, by a sprint, a freeze, the nightly run or six at once', async () => {
      sprints.set(USER, TEN.map((n) => sub(n)));
      await streaks.recalc(workspaceId, USER, d('26'));
      await streaks.recalc(workspaceId, USER, d('26'));
      await streaks.runStreakRefresh(new Date('2026-11-26T18:30:00Z'), workspaceId); // 00:30 Fri 27 in Dhaka
      await Promise.all(Array.from({ length: 6 }, () => streaks.recalc(workspaceId, USER, d('26'))));
      expect(await milestones()).toHaveLength(2);
    });

    it('starts again from 0 after a missed day: the new streak earns its own milestones', async () => {
      // Sun 15 to Thu 19 is 5 days (paid), Sun 22 is missed, then Mon 23 to Thu 26 and Sun 29 are a new run of 5.
      sprints.set(USER, ['15', '16', '17', '18', '19', '23', '24', '25', '26', '29'].map((n) => sub(n)));
      await streaks.recalc(workspaceId, USER, d('19'));
      const afterBreak = await streaks.recalc(workspaceId, USER, d('26'));
      expect(afterBreak.current).toBe(4); // the run restarted on Mon 23
      expect(await milestones()).toHaveLength(1);
      const restarted = await streaks.recalc(workspaceId, USER, d('29'));
      expect(restarted.current).toBe(5);
      expect((await milestones()).map((e) => e.key)).toEqual([`streak:${USER}:${d('15')}:5`, `streak:${USER}:${d('23')}:5`]);
    });

    it('does not pay for a late sprint day: the streak counts on-time sprints only', async () => {
      sprints.set(USER, TEN.map((n) => sub(n, n !== '19')));
      await streaks.recalc(workspaceId, USER, d('19'));
      expect(await milestones()).toHaveLength(0);
    });
  });

  describe('nightly refresh', () => {
    it('drops the streak after a missed day without any new submission, and a second run changes nothing', async () => {
      sprints.set(USER, [sub('16'), sub('17'), sub('18')]);
      now = new Date('2026-11-18T10:00:00Z'); // Wed 18 evening
      await streaks.runStreakRefresh(now, workspaceId);
      expect((await row())?.current).toBe(3);

      now = new Date('2026-11-20T00:30:00Z'); // Fri 20 morning, Thu 19 was missed
      const first = await streaks.runStreakRefresh(now, workspaceId);
      expect(first).toEqual({ handled: 2, failed: 0 }); // USER and OTHER
      expect((await row())?.current).toBe(0);
      expect((await row())?.longest).toBe(3);

      const before = await row();
      await streaks.runStreakRefresh(now, workspaceId);
      expect(await row()).toMatchObject({ current: before?.current, longest: before?.longest });
    });

    it('counts a failing user and carries on with the others', async () => {
      const failing = { submissionsOf: async (_db: unknown, userId: string) => {
        if (userId === USER) throw new Error('boom');
        return [];
      } };
      const service = new StreakService(prisma, failing as never, calendar, { now: () => now }, NO_STREAK_MILESTONES);
      expect(await service.runStreakRefresh(now, workspaceId)).toEqual({ handled: 1, failed: 1 });
    });
  });

  describe('grantFreeze', () => {
    it('freezes a day, recalculates the streak, and stores the reason', async () => {
      sprints.set(USER, [sub('16'), sub('18'), sub('19')]);
      await streaks.recalc(workspaceId, USER);
      expect((await row())?.current).toBe(2);

      await freeze(d('17'), 'Sick leave, certificate seen');

      expect((await row())?.current).toBe(3); // Tue 17 no longer breaks it
      const stored = await prisma.streakFreeze.findMany({ where: { userId: USER } });
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ source: 'LEAVE', reason: 'Sick leave, certificate seen', grantedById: 'PM001' });
      expect(stored[0]!.date.toISOString().slice(0, 10)).toBe(d('17'));
    });

    it('refuses a second freeze for the same user and date (ALREADY_FROZEN)', async () => {
      await freeze(d('17'));
      await expect(freeze(d('17'), 'Again')).rejects.toMatchObject({ code: 'ALREADY_FROZEN' });
      expect(await prisma.streakFreeze.count({ where: { userId: USER } })).toBe(1);
    });

    it('lets exactly one of 6 simultaneous freezes for one date win', async () => {
      const attempts = await Promise.allSettled(Array.from({ length: 6 }, () => freeze(d('17'))));
      expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
      for (const a of attempts.filter((x) => x.status === 'rejected')) {
        expect((a as PromiseRejectedResult).reason).toMatchObject({ code: 'ALREADY_FROZEN' });
      }
    });

    it('an unknown user, or a user of another workspace, is NOT_FOUND and nothing is written', async () => {
      await expect(
        streaks.grantFreeze({ workspaceId: randomUUID(), pmId: 'PM002', userId: USER, date: d('17'), source: 'LEAVE', reason: 'x' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(await prisma.streakFreeze.count({ where: { userId: USER } })).toBe(0);
    });

    it("lets another PM of the workspace grant a freeze for any user of the workspace", async () => {
      await freeze(d('17'), 'Approved leave', 'PM002');
      const stored = await prisma.streakFreeze.findMany({ where: { userId: USER } });
      expect(stored).toMatchObject([{ source: 'LEAVE', reason: 'Approved leave', grantedById: 'PM002' }]);
      expect(stored[0]!.date.toISOString().slice(0, 10)).toBe(d('17'));
    });

    it('validates: a reason, a real date, a known source, an existing user', async () => {
      await expect(freeze(d('17'), '   ')).rejects.toMatchObject({ code: 'REASON_REQUIRED' });
      await expect(freeze('2026-02-30')).rejects.toMatchObject({ code: 'VALIDATION' });
      await expect(freeze('tomorrow')).rejects.toMatchObject({ code: 'VALIDATION' });
      await expect(
        streaks.grantFreeze({ workspaceId, pmId: 'PM001', userId: USER, date: d('17'), source: 'NOPE' as never, reason: 'x' }),
      ).rejects.toMatchObject({ code: 'VALIDATION' });
      await expect(freeze(d('17'), 'x', 'PM001', 'BS99999')).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(await prisma.streakFreeze.count({ where: { workspaceId } })).toBe(0);
    });

    it('rolls the freeze back if the streak recalculation fails', async () => {
      const failing = { submissionsOf: async () => { throw new Error('sprint source down'); } };
      const service = new StreakService(prisma, failing as never, calendar, { now: () => now }, NO_STREAK_MILESTONES);
      await expect(
        service.grantFreeze({ workspaceId, pmId: 'PM001', userId: USER, date: d('17'), source: 'LEAVE', reason: 'x' }),
      ).rejects.toThrow('sprint source down');
      expect(await prisma.streakFreeze.count({ where: { userId: USER } })).toBe(0);
    });
  });
  describe('weekOf (the streak dots)', () => {
    it('gives Sunday to Saturday with done, frozen, missed, upcoming and weekend days', async () => {
      // As of Thu 19: Sun on time, Mon late, Tue on leave, Wed nothing, Thu not yet.
      sprints.set(USER, [sub('15'), sub('16', false)]);
      calendar.setFrozenDays(USER, [d('17')]);

      const week = await streaks.weekOf(workspaceId, USER, d('19'));

      expect(week.map((x) => `${x.date.slice(8)} ${x.state}`)).toEqual([
        '15 DONE',
        '16 MISSED',
        '17 FROZEN',
        '18 MISSED',
        '19 UPCOMING',
        '20 WEEKEND',
        '21 WEEKEND',
      ]);
    });
  });

});
