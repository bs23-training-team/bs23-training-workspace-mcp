/**
 * notifications: a PM's check boxes (NotificationPreferenceService) and their effect on the bell, against a REAL PostgreSQL
 * database (the unit tests use a mocked Prisma).
 *
 * NOT RUN BY DEFAULT. Same rules as directory-list.e2e-spec.ts: point it at a throw-away TEST database.
 * It writes rows only inside its own workspace and removes them at the end.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * The database name must contain "test" and E2E_CONFIRM_TEST_DB must be "yes".
 * Never point this at the shared / central database. The migration must already be applied.
 *
 * What it proves that a mocked Prisma cannot: with nothing saved every box is on, a switch is saved once per PM (the group name
 * in `category`), a switched-off group's notices leave the PM's list, count and "mark all as read" (and come back when it is
 * switched on again), another PM and a user are not affected, and an always-shown type stays visible.
 */

import { randomBytes } from 'node:crypto';

import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../../src/prisma/prisma.service.js';
import { NotificationBellService } from '../../src/modules/notifications/notification-bell.service.js';
import { NotificationPreferenceService } from '../../src/modules/notifications/notification-preference.service.js';

const url = process.env['TEST_DATABASE_URL'];
const confirmed = process.env['E2E_CONFIRM_TEST_DB'] === 'yes';

if (url) {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!/test/i.test(name) || !confirmed) {
    throw new Error(
      'Refusing to run: TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".',
    );
  }
}

const suite = url ? describe : describe.skip;

suite('notification check boxes against real PostgreSQL', () => {
  const run = randomBytes(3).toString('hex');
  const rnd = () => Math.floor(100000 + Math.random() * 800000);
  const pmA = `PM9${rnd()}`;
  const pmB = `PM9${rnd()}`;
  const user = `BS239${rnd()}`;

  let prisma: PrismaService;
  let bell: NotificationBellService;
  let preferences: NotificationPreferenceService;
  let workspaceId: string;

  const notice = (data: Record<string, unknown>) =>
    prisma.notification.create({ data: { workspaceId, message: 'M', ...data } as never });

  const a = () => ({ workspaceId, pmId: pmA });
  const b = () => ({ workspaceId, pmId: pmB });
  const titlesOf = async (who: { workspaceId: string; pmId?: string; userId?: string }) =>
    (await bell.list(who, {})).items.map((i) => i.title).sort();

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    preferences = new NotificationPreferenceService(prisma);
    bell = new NotificationBellService(prisma, preferences);

    const ws = await prisma.workspace.create({ data: { name: `e2e boxes ${run}`, slug: `e2e-boxes-${run}` } });
    workspaceId = ws.id;
    for (const [id, label] of [[pmA, 'a'], [pmB, 'b']] as const) {
      await prisma.pm.create({ data: { pmId: id, workspaceId, name: label, email: `e2e-boxes-${label}-${run}@example.test`, emailVerified: true } });
    }
    await prisma.user.create({
      data: {
        userId: user,
        workspaceId,
        name: 'User',
        email: `${user.toLowerCase()}-${run}@example.test`,
        emailVerified: true,
        resource: 'TRAINEE',
        pmId: pmA,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-01-01T00:00:00Z'),
      },
    });

    // The same four notices for each PM: two of the assessment group, one course request, one account security (always shown).
    for (const pmId of [pmA, pmB]) {
      await notice({ pmId, category: 'Assessment', title: 'assessment' });
      await notice({ pmId, category: 'Skill report submitted', title: 'report' });
      await notice({ pmId, category: 'Course request', title: 'course' });
      await notice({ pmId, category: 'Account security', title: 'security' });
    }
    await notice({ userId: user, category: 'Assessment result', title: 'result' }); // a user type of the assessment group
  }, 60_000);

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { workspaceId } });
    await prisma.notificationPreference.deleteMany({ where: { workspaceId } });
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.pm.deleteMany({ where: { workspaceId } });
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  it('with nothing saved every box is on and every notice shows', async () => {
    const { items } = await preferences.list(a());
    expect(items).toHaveLength(7);
    expect(items.every((i) => i.enabled)).toBe(true);
    expect(await titlesOf(a())).toEqual(['assessment', 'course', 'report', 'security']);
  });

  it('switching a group off saves one row with the group name and hides all its notices', async () => {
    const answer = await preferences.set(a(), 'Skill analysis assessment', false);
    expect(answer.items.find((i) => i.group === 'Skill analysis assessment')!.enabled).toBe(false);

    const rows = await prisma.notificationPreference.findMany({ where: { workspaceId, pmId: pmA } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ pmId: pmA, userId: null, category: 'Skill analysis assessment', enabled: false });

    expect(await titlesOf(a())).toEqual(['course', 'security']);
    expect((await bell.unreadCount(a())).count).toBe(2);
  });

  it('switching the same box again changes the one row, it does not add another', async () => {
    await preferences.set(a(), 'Skill analysis assessment', false);
    expect(await prisma.notificationPreference.count({ where: { workspaceId, pmId: pmA } })).toBe(1);
  });

  it('another PM and a user are not affected', async () => {
    expect(await titlesOf(b())).toEqual(['assessment', 'course', 'report', 'security']);
    expect(await titlesOf({ workspaceId, userId: user })).toEqual(['result']); // a user has no boxes: the assessment group does not filter it
  });

  it('"mark all as read" leaves the hidden notices unread', async () => {
    await bell.markAllRead(a());
    expect((await bell.unreadCount(a())).count).toBe(0);
    const hidden = await prisma.notification.findMany({ where: { workspaceId, pmId: pmA, category: { in: ['Assessment', 'Skill report submitted'] } } });
    expect(hidden.every((r) => r.readAt === null)).toBe(true);
  });

  it('switching the group on again brings the notices back (still unread)', async () => {
    await preferences.set(a(), 'Skill analysis assessment', true);
    expect(await titlesOf(a())).toEqual(['assessment', 'course', 'report', 'security']);
    expect((await bell.unreadCount(a())).count).toBe(2);
  });

  it('a single box off hides only its type', async () => {
    await preferences.set(a(), 'Course request', false);
    expect(await titlesOf(a())).toEqual(['assessment', 'report', 'security']);
    await preferences.set(a(), 'Course request', true);
  });

  it('refuses an unknown box, a user-only type and a locked box, and saves nothing', async () => {
    const before = await prisma.notificationPreference.count({ where: { workspaceId } });
    await expect(preferences.set(a(), 'Level up', false)).rejects.toBeInstanceOf(BadRequestException);
    await expect(preferences.set(a(), 'nonsense', false)).rejects.toBeInstanceOf(BadRequestException);
    await expect(preferences.set(a(), 'Account security', false)).rejects.toBeInstanceOf(BadRequestException);
    expect(await prisma.notificationPreference.count({ where: { workspaceId } })).toBe(before);
  });

  it('an always-shown notice stays visible even if a row says its group is off', async () => {
    await prisma.notificationPreference.upsert({
      where: { pmId_category: { pmId: pmB, category: 'Account security' } },
      create: { workspaceId, pmId: pmB, category: 'Account security', enabled: false },
      update: { enabled: false },
    });
    expect(await titlesOf(b())).toContain('security');
    expect((await preferences.list(b())).items.find((i) => i.group === 'Account security')).toMatchObject({ enabled: true, locked: true });
  });

  it('a notice and a saved switch of a removed sprint type still load', async () => {
    // "Sprint awaiting review" and "Sprint verified" are no longer types, but old rows may still hold them.
    await notice({ pmId: pmB, category: 'Sprint awaiting review', title: 'old sprint pm notice' });
    await notice({ userId: user, category: 'Sprint verified', title: 'old sprint user notice' });
    await prisma.notificationPreference.create({
      data: { workspaceId, pmId: pmB, category: 'Sprint awaiting review', enabled: false },
    });

    expect(await titlesOf(b())).toContain('old sprint pm notice');
    expect(await titlesOf({ workspaceId, userId: user })).toContain('old sprint user notice');
    expect((await bell.unreadCount(b())).count).toBeGreaterThan(0);

    const { items } = await preferences.list(b());
    expect(items).toHaveLength(7);
    expect(items.map((i) => i.group)).not.toContain('Sprint awaiting review');
    expect(await preferences.switchedOffGroups(b())).toContain('Sprint awaiting review');

    await prisma.notification.deleteMany({ where: { workspaceId, title: { in: ['old sprint pm notice', 'old sprint user notice'] } } });
    await prisma.notificationPreference.deleteMany({ where: { workspaceId, pmId: pmB, category: 'Sprint awaiting review' } });
  });

  it('old notices and saved switches of the four removed types (Appeal, Retake request, Course request decided, DS meeting scheduled) still load', async () => {
    // Nothing sends these types any more and they are not in NOTIFICATION_TYPES, but rows saved earlier may still hold them.
    const removed = ['Appeal', 'Retake request', 'Course request decided', 'DS meeting scheduled'];
    await notice({ pmId: pmB, category: 'Appeal', title: 'old appeal notice' });
    await notice({ pmId: pmB, category: 'Retake request', title: 'old retake request notice' });
    await notice({ userId: user, category: 'Course request decided', title: 'old course decided notice' });
    await notice({ userId: user, category: 'DS meeting scheduled', title: 'old ds meeting notice' });
    for (const category of removed) {
      await prisma.notificationPreference.create({ data: { workspaceId, pmId: pmB, category, enabled: false } });
    }

    const pmTitles = await titlesOf(b());
    expect(pmTitles).toEqual(expect.arrayContaining(['old appeal notice', 'old retake request notice']));
    expect(await titlesOf({ workspaceId, userId: user })).toEqual(expect.arrayContaining(['old course decided notice', 'old ds meeting notice']));
    expect((await bell.unreadCount(b())).count).toBeGreaterThan(0);
    expect((await bell.unreadCount({ workspaceId, userId: user })).count).toBeGreaterThan(0);

    const { items } = await preferences.list(b());
    expect(items).toHaveLength(7);
    expect(items.map((i) => i.group)).toEqual(expect.not.arrayContaining(removed));
    expect(await preferences.switchedOffGroups(b())).toEqual(expect.arrayContaining(removed));
    await bell.markAllRead(b());

    await prisma.notification.deleteMany({ where: { workspaceId, category: { in: removed } } });
    await prisma.notificationPreference.deleteMany({ where: { workspaceId, pmId: pmB, category: { in: removed } } });
    expect(await prisma.notification.count({ where: { workspaceId, category: { in: removed } } })).toBe(0);
  });
});
