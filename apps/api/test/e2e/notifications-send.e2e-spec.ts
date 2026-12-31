/**
 * notifications: NotificationsService.notifyPm / notifyUser against a REAL PostgreSQL database (the unit tests use a
 * mocked Prisma).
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
 * What it proves that a mocked Prisma cannot: a PM notice has pmId and no userId, a user notice has userId and no pmId (the
 * table allows exactly one), the link is saved as null when missing, and a notice written in a transaction that fails is gone.
 */

import { randomBytes } from 'node:crypto';

import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../../src/prisma/prisma.service.js';
import { NotificationsService } from '../../src/modules/notifications/notifications.service.js';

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

suite('notifications service against real PostgreSQL', () => {
  const run = randomBytes(3).toString('hex');
  const pmId = `PM9${Math.floor(100000 + Math.random() * 899999)}`;
  const userId = `BS239${Math.floor(100000 + Math.random() * 800000)}`;

  let prisma: PrismaService;
  let service: NotificationsService;
  let workspaceId: string;

  beforeAll(async () => {
    const config = new ConfigService({ DATABASE_URL: url });
    prisma = new PrismaService(config);
    service = new NotificationsService();

    const ws = await prisma.workspace.create({ data: { name: `e2e notices ${run}`, slug: `e2e-notices-${run}` } });
    workspaceId = ws.id;
    await prisma.pm.create({
      data: { pmId, workspaceId, name: 'PM', email: `e2e-notices-${run}@example.test`, emailVerified: true },
    });
    await prisma.user.create({
      data: {
        userId,
        workspaceId,
        name: 'User',
        email: `${userId.toLowerCase()}-${run}@example.test`,
        emailVerified: true,
        resource: 'TRAINEE',
        pmId,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-01-01T00:00:00Z'),
      },
    });
  }, 60_000);

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { workspaceId } });
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.pm.deleteMany({ where: { workspaceId } });
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  it('notifyPm saves a row with pmId and no userId', async () => {
    await service.notifyPm(prisma, { workspaceId, pmId, category: 'Assessment', title: 'T-pm', message: 'M', link: '/pm/x' });
    const row = await prisma.notification.findFirstOrThrow({ where: { workspaceId, title: 'T-pm' } });
    expect(row.pmId).toBe(pmId);
    expect(row.userId).toBeNull();
    expect(row.category).toBe('Assessment');
    expect(row.link).toBe('/pm/x');
    expect(row.readAt).toBeNull();
  });

  it('notifyUser saves a row with userId and no pmId, and a missing link is null', async () => {
    await service.notifyUser(prisma, { workspaceId, userId, category: 'Leave decided', title: 'T-user', message: 'M' });
    const row = await prisma.notification.findFirstOrThrow({ where: { workspaceId, title: 'T-user' } });
    expect(row.userId).toBe(userId);
    expect(row.pmId).toBeNull();
    expect(row.link).toBeNull();
  });

  it('a notice written in a transaction that fails is not saved', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await service.notifyUser(tx, { workspaceId, userId, category: 'Level up', title: 'T-rollback', message: 'M' });
        throw new Error('the change failed');
      }),
    ).rejects.toThrow('the change failed');
    expect(await prisma.notification.count({ where: { workspaceId, title: 'T-rollback' } })).toBe(0);
  });

  it('a notice written in a transaction that succeeds is saved', async () => {
    await prisma.$transaction(async (tx) => {
      await service.notifyPm(tx, { workspaceId, pmId, category: 'Course request', title: 'T-commit', message: 'M' });
    });
    expect(await prisma.notification.count({ where: { workspaceId, title: 'T-commit' } })).toBe(1);
  });

  it('a wrong audience saves nothing', async () => {
    await expect(
      service.notifyPm(prisma, { workspaceId, pmId, category: 'Kudos received', title: 'T-wrong', message: 'M' }),
    ).rejects.toThrow();
    expect(await prisma.notification.count({ where: { workspaceId, title: 'T-wrong' } })).toBe(0);
  });
});
