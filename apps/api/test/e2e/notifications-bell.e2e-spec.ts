/**
 * notifications: the bell (NotificationBellService) against a REAL PostgreSQL database (the unit tests use a mocked Prisma).
 *
 * NOT RUN BY DEFAULT. Same rules as directory-list.e2e-spec.ts: point it at a throw-away TEST database.
 * It writes rows only inside its own workspaces and removes them at the end.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * The database name must contain "test" and E2E_CONFIRM_TEST_DB must be "yes".
 * Never point this at the shared / central database. The migration must already be applied.
 *
 * What it proves that a mocked Prisma cannot: a PM and a user each see only their own notices (also not those of another account of
 * the same workspace or of another workspace), the list is newest first and pages by cursor, the unread count follows "mark as read",
 * a notice of another account is "not found", and "mark all as read" skips a retake request that still waits for a decision.
 */

import { randomBytes } from 'node:crypto';

import { NotFoundException } from '@nestjs/common';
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

suite('notification bell against real PostgreSQL', () => {
  const run = randomBytes(3).toString('hex');
  const rnd = () => Math.floor(100000 + Math.random() * 800000);
  const pmA = `PM9${rnd()}`;
  const pmB = `PM9${rnd()}`;
  const userA = `BS239${rnd()}`;
  const userB = `BS239${rnd()}`;
  const otherPm = `PM9${rnd()}`;

  let prisma: PrismaService;
  let bell: NotificationBellService;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let retakeId: string;

  const notice = (data: Record<string, unknown>) =>
    prisma.notification.create({
      data: { workspaceId, category: 'Assessment', title: 'T', message: 'M', ...data } as never,
    });

  const newUser = (id: string, ws: string, pm: string) =>
    prisma.user.create({
      data: {
        userId: id,
        workspaceId: ws,
        name: `User ${id}`,
        email: `${id.toLowerCase()}-${run}@example.test`,
        emailVerified: true,
        resource: 'TRAINEE',
        pmId: pm,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-01-01T00:00:00Z'),
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    bell = new NotificationBellService(prisma, new NotificationPreferenceService(prisma));

    const ws = await prisma.workspace.create({ data: { name: `e2e bell ${run}`, slug: `e2e-bell-${run}` } });
    const other = await prisma.workspace.create({ data: { name: `e2e bell other ${run}`, slug: `e2e-bell-other-${run}` } });
    workspaceId = ws.id;
    otherWorkspaceId = other.id;
    const pm = (id: string, wsId: string, label: string) =>
      prisma.pm.create({ data: { pmId: id, workspaceId: wsId, name: label, email: `e2e-bell-${label}-${run}@example.test`, emailVerified: true } });
    await pm(pmA, workspaceId, 'a');
    await pm(pmB, workspaceId, 'b');
    await pm(otherPm, otherWorkspaceId, 'other');
    await newUser(userA, workspaceId, pmA);
    await newUser(userB, workspaceId, pmA);

    // PM A: three notices, oldest first by createdAt (n1 is read)
    await notice({ pmId: pmA, title: 'a1', createdAt: new Date('2026-12-01T09:00:00Z'), readAt: new Date('2026-12-01T10:00:00Z') });
    await notice({ pmId: pmA, title: 'a2', createdAt: new Date('2026-12-02T09:00:00Z') });
    await notice({ pmId: pmA, title: 'a3', createdAt: new Date('2026-12-03T09:00:00Z') });
    // PM B and user A and user B and another workspace: must never show for PM A
    await notice({ pmId: pmB, title: 'b1' });
    await notice({ userId: userA, category: 'Leave decided', title: 'u1' });
    await notice({ userId: userB, category: 'Leave decided', title: 'ub1' });
    await prisma.notification.create({
      data: { workspaceId: otherWorkspaceId, pmId: otherPm, category: 'Assessment', title: 'x1', message: 'M' },
    });
    // A retake request that still waits for a decision, and a notice about it
    const retake = await prisma.retakeRequest.create({ data: { workspaceId, userId: userA, status: 'PENDING' } });
    retakeId = retake.id;
    await notice({ pmId: pmB, title: 'retake-waiting', retakeRequestId: retakeId });
  }, 60_000);

  afterAll(async () => {
    for (const wsId of [workspaceId, otherWorkspaceId].filter(Boolean)) {
      await prisma.notification.deleteMany({ where: { workspaceId: wsId } });
      await prisma.retakeRequest.deleteMany({ where: { workspaceId: wsId } });
      await prisma.user.deleteMany({ where: { workspaceId: wsId } });
      await prisma.pm.deleteMany({ where: { workspaceId: wsId } });
      await prisma.workspace.delete({ where: { id: wsId } });
    }
    await prisma.$disconnect();
  });

  // Read when a test runs: the workspace id exists only after beforeAll.
  const owner = () => ({ workspaceId });
  const titles = async (who: { pmId?: string; userId?: string }, query = {}) =>
    (await bell.list({ ...owner(), ...who }, query)).items.map((i) => i.title);

  it('a PM sees only its own notices, newest first', async () => {
    expect(await titles({ pmId: pmA })).toEqual(['a3', 'a2', 'a1']);
  });

  it('another PM and a user each see only their own notices', async () => {
    expect(await titles({ pmId: pmB })).toEqual(expect.arrayContaining(['b1', 'retake-waiting']));
    expect(await titles({ pmId: pmB })).not.toContain('a3');
    expect(await titles({ userId: userA })).toEqual(['u1']);
    expect(await titles({ userId: userB })).toEqual(['ub1']);
  });

  it('a notice of another workspace never shows', async () => {
    // the other PM asks in the wrong workspace: nothing; in its own workspace it sees its own notice only
    expect(await titles({ pmId: otherPm })).toEqual([]);
    expect((await bell.list({ workspaceId: otherWorkspaceId, pmId: otherPm }, {})).items.map((i) => i.title)).toEqual(['x1']);
    expect(await titles({ pmId: pmA })).not.toContain('x1');
  });

  it('pages by cursor', async () => {
    const first = await bell.list({ ...owner(), pmId: pmA }, { limit: 2 });
    expect(first.items.map((i) => i.title)).toEqual(['a3', 'a2']);
    expect(first.nextCursor).not.toBeNull();
    const second = await bell.list({ ...owner(), pmId: pmA }, { limit: 2, cursor: first.nextCursor ?? undefined });
    expect(second.items.map((i) => i.title)).toEqual(['a1']);
    expect(second.nextCursor).toBeNull();
  });

  it('a cursor taken from another account gives an empty page', async () => {
    const mine = await bell.list({ ...owner(), pmId: pmA }, { limit: 1 });
    const page = await bell.list({ ...owner(), userId: userA }, { cursor: mine.items[0].id });
    expect(page).toEqual({ items: [], nextCursor: null });
  });

  it('the unread count follows "mark as read"', async () => {
    expect((await bell.unreadCount({ ...owner(), pmId: pmA })).count).toBe(2);
    const a3 = (await bell.list({ ...owner(), pmId: pmA }, {})).items.find((i) => i.title === 'a3')!;
    await bell.markRead({ ...owner(), pmId: pmA }, a3.id);
    expect((await bell.unreadCount({ ...owner(), pmId: pmA })).count).toBe(1);
    // marking again changes nothing (the first reading time stays)
    const before = (await bell.list({ ...owner(), pmId: pmA }, {})).items.find((i) => i.title === 'a3')!.readAt;
    await bell.markRead({ ...owner(), pmId: pmA }, a3.id);
    const after = (await bell.list({ ...owner(), pmId: pmA }, {})).items.find((i) => i.title === 'a3')!.readAt;
    expect(after).toBe(before);
  });

  it('marking another account notice as read is "not found" and changes nothing', async () => {
    const b1 = (await bell.list({ ...owner(), pmId: pmB }, {})).items.find((i) => i.title === 'b1')!;
    await expect(bell.markRead({ ...owner(), pmId: pmA }, b1.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(bell.markRead({ ...owner(), userId: userA }, b1.id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: b1.id } })).readAt).toBeNull();
  });

  it('"mark all as read" reads only the own rows and skips a retake request that still waits', async () => {
    await bell.markAllRead({ ...owner(), pmId: pmA });
    expect((await bell.unreadCount({ ...owner(), pmId: pmA })).count).toBe(0);
    // another account is not touched
    expect((await bell.unreadCount({ ...owner(), userId: userA })).count).toBe(1);

    await bell.markAllRead({ ...owner(), pmId: pmB });
    const rows = await prisma.notification.findMany({ where: { workspaceId, pmId: pmB } });
    expect(rows.find((r) => r.title === 'b1')!.readAt).not.toBeNull();
    expect(rows.find((r) => r.title === 'retake-waiting')!.readAt).toBeNull(); // still waits for a decision

    // once the request is decided, "mark all as read" reads it too
    await prisma.retakeRequest.update({ where: { id: retakeId }, data: { status: 'REJECTED' } });
    await bell.markAllRead({ ...owner(), pmId: pmB });
    expect((await prisma.notification.findFirstOrThrow({ where: { workspaceId, title: 'retake-waiting' } })).readAt).not.toBeNull();
  });
});
