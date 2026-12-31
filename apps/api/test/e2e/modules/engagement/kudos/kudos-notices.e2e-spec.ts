import { randomUUID } from 'node:crypto';
import type { UserResource } from '../../../../../src/generated/prisma/enums.js';
import type { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { XpLedgerService, XpRulesService } from '../../../../../src/modules/growth-core/index.js';
import { createTestPrisma } from '../../../../support/modules/growth-core/testing/test-db.js';
import { parseDay } from '../../../../../src/modules/growth-core/time/org-time.js';
import { NotificationsService } from '../../../../../src/modules/notifications/notifications.service.js';
import { KudosService } from '../../../../../src/modules/engagement/kudos/kudos.service.js';

// Kudos with the notifications module's REAL NotificationsService (the other kudos specs use a fake that records notices in memory).
// Checks that the notices are really saved in the Notification table, with the right owner, and that a refused kudos saves none.
// Needs the local database (pnpm infra:up, db:deploy). Run: pnpm --filter api test:e2e
// Own temporary workspace, users and notices, removed afterwards. A1, A2 and S1 (SBU) are created by the first PM, B1 by the second; a third PM sits in another workspace.

describe('KudosService notices with the real NotificationsService (database)', () => {
  const tag = randomUUID().slice(0, 6);
  const id = (name: string) => `TN${name}${tag}`;
  const [A1, A2, B1, S1] = [id('A1'), id('A2'), id('B1'), id('S1')];

  let prisma: PrismaService;
  let kudos: KudosService;
  let workspaceId: string;
  let otherWorkspaceId: string;
  const [PM_A, PM_B, PM_OTHER] = [id('PMA'), id('PMB'), id('PMO')];

  const makeUser = (userId: string, pmId: string, resource: UserResource = 'TRAINEE') =>
    prisma.user.create({
      data: {
        userId,
        workspaceId,
        email: `${userId.toLowerCase()}@notice-test.invalid`,
        name: `Name ${userId}`,
        resource,
        pmId,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: parseDay('2026-01-01'),
      },
    });
  const send = (from: string, to: string) =>
    kudos.send({ workspaceId, fromUserId: from, toUserId: to, category: 'HELPFUL', message: 'Thanks for the help' });
  const notices = () => prisma.notification.findMany({ where: { workspaceId }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    prisma = createTestPrisma();
    workspaceId = (await prisma.workspace.create({ data: { name: 'Notice test', slug: `t-notice-${tag}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'Notice other', slug: `t-notice-o-${tag}` } })).id;
    await prisma.xpRule.create({ data: { workspaceId } });
    for (const [pmId, ws] of [[PM_A, workspaceId], [PM_B, workspaceId], [PM_OTHER, otherWorkspaceId]] as const) {
      await prisma.pm.create({ data: { pmId, workspaceId: ws, email: `${pmId.toLowerCase()}@notice-test.invalid`, name: `Name ${pmId}` } });
    }
    await makeUser(A1, PM_A);
    await makeUser(A2, PM_A);
    await makeUser(B1, PM_B);
    await makeUser(S1, PM_A, 'SBU');
  });

  beforeEach(() => {
    kudos = new KudosService(prisma, new XpLedgerService(prisma), new XpRulesService(prisma), new NotificationsService(), {
      now: () => new Date('2026-11-16T06:00:00Z'), // Monday noon in Dhaka
    });
  });

  afterEach(async () => {
    await prisma.notification.deleteMany({ where: { workspaceId } });
    await prisma.xpReview.deleteMany({ where: { workspaceId } });
    await prisma.xpEvent.deleteMany({ where: { workspaceId } });
    await prisma.kudos.deleteMany({ where: { workspaceId } });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } } });
    await prisma.xpReview.deleteMany({ where: { workspaceId } });
    await prisma.xpEvent.deleteMany({ where: { workspaceId } });
    await prisma.kudos.deleteMany({ where: { workspaceId } });
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.pm.deleteMany({ where: { pmId: { in: [PM_A, PM_B, PM_OTHER] } } });
    await prisma.xpRule.deleteMany({ where: { workspaceId } });
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceId, otherWorkspaceId] } } });
    await prisma.$disconnect();
  });

  it('a kudos saves one "Kudos received" notice for the receiver only: unread, with the sender and the message, and no PM notice', async () => {
    await send(A1, A2);

    const rows = await notices();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workspaceId, userId: A2, pmId: null, category: 'Kudos received', title: 'Kudos received', readAt: null });
    expect(rows[0]?.message).toContain(`Name ${A1}`);
    expect(rows[0]?.message).toContain('Thanks for the help');
  });

  it('a mutual exchange saves one "Suspicious kudos" notice for every PM of the workspace (none for a user, none for a PM of another workspace)', async () => {
    await send(A1, B1);
    await send(B1, A1);

    const pmRows = (await notices()).filter((n) => n.pmId !== null);
    expect(pmRows.map((n) => n.pmId ?? '').sort((a, b) => a.localeCompare(b))).toEqual([PM_A, PM_B].sort((a, b) => a.localeCompare(b)));
    for (const row of pmRows) expect(row).toMatchObject({ userId: null, category: 'Suspicious kudos', readAt: null });
    expect((await notices()).filter((n) => n.userId !== null)).toHaveLength(2); // one "Kudos received" for each kudos
  });

  it('a mutual exchange between two people created by the same PM still reaches every PM of the workspace, once each', async () => {
    await send(A1, A2);
    await send(A2, A1);

    const pmRows = (await notices()).filter((n) => n.pmId !== null);
    expect(pmRows.map((n) => n.pmId ?? '').sort((a, b) => a.localeCompare(b))).toEqual([PM_A, PM_B].sort((a, b) => a.localeCompare(b)));
    for (const row of pmRows) expect(row).toMatchObject({ category: 'Suspicious kudos' });
  });

  it('a refused kudos saves no notice (another type, and the same person again inside the cooldown)', async () => {
    await expect(send(A1, S1)).rejects.toMatchObject({ code: 'FORBIDDEN_SCOPE' });
    expect(await notices()).toHaveLength(0);

    await send(A1, A2);
    expect(await notices()).toHaveLength(1);
    await expect(send(A1, A2)).rejects.toMatchObject({ code: 'COOLDOWN' });
    expect(await notices()).toHaveLength(1);
  });
});
