/**
 * Leave notices against a REAL PostgreSQL database (the unit tests in leave.service.spec.ts use a mocked Prisma).
 *
 * A trainee asks for leave: every PM of the workspace gets a "Leave requested" notice, a PM who switched the group off does not see it in
 * the bell, a PM of another workspace gets nothing. A PM approves: the trainee gets "Leave decided". A notice that fails undoes the
 * request or the decision (they are one transaction), and a refused decision sends nothing.
 *
 * NOT RUN BY DEFAULT. Same rules as directory-list.e2e-spec.ts: point it at a throw-away TEST database.
 * It writes rows only inside its own two workspaces and removes them at the end.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * The database name must contain "test" and E2E_CONFIRM_TEST_DB must be "yes". The migration must already be applied.
 */

import { randomBytes } from 'node:crypto';

import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { LeaveService } from '../../src/modules/attendance/leave/leave.service.js';
import type { AttendanceActor } from '../../src/modules/attendance/dto/erp-attendance.dto.js';
import { NotificationBellService } from '../../src/modules/notifications/notification-bell.service.js';
import { NotificationPreferenceService } from '../../src/modules/notifications/notification-preference.service.js';
import { NotificationsService } from '../../src/modules/notifications/notifications.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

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

suite('leave notices (real PostgreSQL)', () => {
  const run = randomBytes(3).toString('hex');
  const rnd = () => Math.floor(100000 + Math.random() * 800000);
  const pmA = `PM9${rnd()}`;
  const pmB = `PM9${rnd()}`; // switches the "Leave requested" group off
  const pmC = `PM9${rnd()}`;
  const pmOther = `PM9${rnd()}`; // another workspace
  const trainee = `BS239${rnd()}`;

  let prisma: PrismaService;
  let notifications: NotificationsService;
  let leave: LeaveService;
  let bell: NotificationBellService;
  let preferences: NotificationPreferenceService;
  let workspaceId: string;
  let otherWorkspaceId: string;
  const afterStreakChange = vi.fn(async () => undefined);

  const asTrainee = (): AttendanceActor => ({ sub: trainee, workspaceId, role: 'USER' });
  const asPm = (pmId: string): AttendanceActor => ({ sub: pmId, workspaceId, role: 'PM' });
  const bellOf = async (who: { pmId?: string; userId?: string }) => (await bell.list({ workspaceId, ...who }, {})).items;
  const noticesIn = (category: string) => prisma.notification.findMany({ where: { workspaceId, category }, orderBy: { createdAt: 'asc' } });

  const newPm = (id: string, ws: string, tag: string) =>
    prisma.pm.create({ data: { pmId: id, workspaceId: ws, name: `PM ${tag}`, email: `e2e-leave-${tag}-${run}@example.test`, emailVerified: true } });

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    notifications = new NotificationsService();
    leave = new LeaveService(prisma, { afterStreakChange } as never, notifications);
    preferences = new NotificationPreferenceService(prisma);
    bell = new NotificationBellService(prisma, preferences);

    workspaceId = (await prisma.workspace.create({ data: { name: `e2e leave ${run}`, slug: `e2e-leave-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: `e2e leave other ${run}`, slug: `e2e-leave-other-${run}` } })).id;
    await newPm(pmA, workspaceId, 'a');
    await newPm(pmB, workspaceId, 'b');
    await newPm(pmC, workspaceId, 'c');
    await newPm(pmOther, otherWorkspaceId, 'other');
    await prisma.user.create({
      data: {
        userId: trainee,
        workspaceId,
        name: 'Leave Trainee',
        email: `${trainee.toLowerCase()}-${run}@example.test`,
        emailVerified: true,
        resource: 'TRAINEE',
        pmId: pmA,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-01-01T00:00:00Z'),
      },
    });
  }, 60_000);

  afterAll(async () => {
    for (const ws of [workspaceId, otherWorkspaceId].filter(Boolean)) {
      await prisma.notification.deleteMany({ where: { workspaceId: ws } });
      await prisma.notificationPreference.deleteMany({ where: { workspaceId: ws } });
      await prisma.leaveDecision.deleteMany({ where: { workspaceId: ws } });
      await prisma.leaveRequest.deleteMany({ where: { workspaceId: ws } });
      await prisma.user.deleteMany({ where: { workspaceId: ws } });
      await prisma.pm.deleteMany({ where: { workspaceId: ws } });
      await prisma.workspace.delete({ where: { id: ws } });
    }
    await prisma.$disconnect();
  });

  it('a failing notice undoes the request: no request and no notice are left', async () => {
    const failing = vi.spyOn(notifications, 'notifyAllPms').mockRejectedValueOnce(new Error('notice failed'));
    await expect(leave.create(asTrainee(), { start: '2099-03-02', end: '2099-03-03', type: 'Personal', reason: 'Family event' })).rejects.toThrow('notice failed');
    failing.mockRestore();
    expect(await prisma.leaveRequest.count({ where: { workspaceId } })).toBe(0);
    expect(await prisma.notification.count({ where: { workspaceId } })).toBe(0);
  });

  it('a request that is refused sends nothing', async () => {
    await expect(leave.create(asTrainee(), { start: '2099-03-05', end: '2099-03-04', type: 'Personal', reason: 'Wrong order' })).rejects.toThrow();
    expect(await prisma.notification.count({ where: { workspaceId } })).toBe(0);
  });

  let leaveId: string;

  it('a trainee asks for leave: every PM of the workspace gets its own "Leave requested" notice, nobody in another workspace does', async () => {
    await preferences.set({ workspaceId, pmId: pmB }, 'Leave requested', false);

    const item = await leave.create(asTrainee(), { start: '2099-03-02', end: '2099-03-03', type: 'Personal', reason: 'Family event' });
    leaveId = item.id;

    const rows = await noticesIn('Leave requested');
    expect(rows.map((r) => r.pmId).toSorted((a, b) => String(a).localeCompare(String(b)))).toEqual([pmA, pmB, pmC].toSorted((a, b) => a.localeCompare(b)));
    for (const row of rows) {
      expect(row).toMatchObject({
        userId: null,
        title: 'Leave requested',
        message: 'Leave Trainee asked for Personal leave from 2099-03-02 to 2099-03-03.',
        link: '/pm/attendance?tab=leave',
        readAt: null,
      });
    }
    expect(await prisma.notification.count({ where: { workspaceId: otherWorkspaceId } })).toBe(0);
    expect(await prisma.notification.count({ where: { pmId: pmOther } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: trainee } })).toBe(0);
  });

  it('the bell: PM A and PM C see the notice, PM B who switched the "Leave requested" group off does not (the row is still saved)', async () => {
    for (const pm of [pmA, pmC]) {
      const items = await bellOf({ pmId: pm });
      expect(items.map((i) => i.title)).toEqual(['Leave requested']);
      expect(items[0]).toMatchObject({ category: 'Leave requested', link: '/pm/attendance?tab=leave' });
      expect((await bell.unreadCount({ workspaceId, pmId: pm })).count).toBe(1);
    }
    expect(await bellOf({ pmId: pmB })).toEqual([]);
    expect((await bell.unreadCount({ workspaceId, pmId: pmB })).count).toBe(0);
    expect(await prisma.notification.count({ where: { workspaceId, pmId: pmB, category: 'Leave requested' } })).toBe(1);
  });

  it('a decision with a failing notice is undone: the request stays pending, no decision and no streak change', async () => {
    const failing = vi.spyOn(notifications, 'notifyUser').mockRejectedValueOnce(new Error('notice failed'));
    await expect(leave.decide(asPm(pmA), leaveId, { approve: true, note: 'Enjoy' })).rejects.toThrow('notice failed');
    failing.mockRestore();
    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: leaveId } })).status).toBe('PENDING');
    expect(await prisma.leaveDecision.count({ where: { workspaceId } })).toBe(0);
    expect(await prisma.notification.count({ where: { workspaceId, userId: trainee } })).toBe(0);
    expect(afterStreakChange).not.toHaveBeenCalled();
  });

  it('a PM approves: the trainee gets "Leave decided" with the dates and the note, the other PMs get nothing new', async () => {
    await leave.decide(asPm(pmA), leaveId, { approve: true, note: 'Enjoy your leave' });

    const rows = await noticesIn('Leave decided');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: trainee,
      pmId: null,
      title: 'Leave decided',
      message: 'Your Personal leave from 2099-03-02 to 2099-03-03 was approved. Note from your PM: Enjoy your leave',
      link: '/trainee/erp?tab=leave',
      readAt: null,
    });
    const items = await bellOf({ userId: trainee });
    expect(items.map((i) => i.title)).toEqual(['Leave decided']);
    expect((await bell.unreadCount({ workspaceId, userId: trainee })).count).toBe(1);
    expect(await prisma.notification.count({ where: { workspaceId, pmId: { not: null }, category: 'Leave decided' } })).toBe(0);
    expect(afterStreakChange).toHaveBeenCalledTimes(1);
  });

  it('a second decision is refused (409) and sends no second notice', async () => {
    await expect(leave.decide(asPm(pmC), leaveId, { approve: false, note: 'Too late' })).rejects.toBeInstanceOf(ConflictException);
    expect(await noticesIn('Leave decided')).toHaveLength(1);
  });

  it('a PM declines a second request: the trainee is told "declined" and no streak is touched', async () => {
    const item = await leave.create(asTrainee(), { start: '2099-04-06', end: '2099-04-06', type: 'Annual', reason: 'Trip' });
    afterStreakChange.mockClear();

    await leave.decide(asPm(pmB), item.id, { approve: false, note: 'Exam week' });

    const rows = await noticesIn('Leave decided');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ userId: trainee, message: 'Your Annual leave on 2099-04-06 was declined. Note from your PM: Exam week' });
    expect(afterStreakChange).not.toHaveBeenCalled();
  });
});
