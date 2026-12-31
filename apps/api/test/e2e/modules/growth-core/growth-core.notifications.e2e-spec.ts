import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { validateEnv } from '../../../../src/config/env.validation.js';
import { PrismaModule } from '../../../../src/prisma/prisma.module.js';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { NotificationsService } from '../../../../src/modules/notifications/notifications.service.js';
import { GrowthCoreModule } from '../../../../src/modules/growth-core/growth-core.module.js';
import { NOTIFICATIONS } from '../../../../src/modules/growth-core/ports/notification.port.js';
import { loadSeed } from '../../../support/modules/growth-core/testing/test-db.js';
import { ensureTestJwtSecrets } from '../../../support/modules/growth-core/testing/test-env.js';
import { parseDay } from '../../../../src/modules/growth-core/time/org-time.js';
import { manualKey } from '../../../../src/modules/growth-core/xp/xp-keys.js';
import { XpLedgerService } from '../../../../src/modules/growth-core/xp/xp-ledger.service.js';
import { XpReviewService } from '../../../../src/modules/growth-core/xp/xp-review.service.js';

// Growth's notices go through the notifications module's real notifications service, on the caller's transaction.
// Needs the local database (pnpm infra:up, db:deploy, db:seed). Run: pnpm --filter api test:e2e
// A rejection does not change the AWARDED total, so this file cannot disturb the specs that compare totals.

ensureTestJwtSecrets();

describe('GrowthCoreModule notices (notifications service, real database)', () => {
  const runTag = `[test:${randomUUID()}]`;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let review: XpReviewService;
  let ledger: XpLedgerService;
  let notifications: NotificationsService;
  let workspaceId: string;
  const USER = 'BS23001'; // PM001's user
  const PM = 'PM001';

  const pendingEvent = async (): Promise<string> =>
    (
      await ledger.createEvent({
        workspaceId,
        userId: USER,
        source: 'ON_TIME_SPRINT',
        amount: 20,
        key: manualKey(randomUUID()),
        evidence: `${runTag} event`,
        occurredOn: parseDay('2031-08-01'),
      })
    ).event.id;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }), PrismaModule, GrowthCoreModule],
    }).compile();
    prisma = moduleRef.get(PrismaService);
    review = moduleRef.get(XpReviewService);
    ledger = moduleRef.get(XpLedgerService);
    notifications = moduleRef.get(NotificationsService);
    ({ workspaceId } = await loadSeed(prisma));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await prisma.notification.deleteMany({ where: { message: { contains: runTag } } });
    await prisma.xpReview.deleteMany({ where: { xpEvent: { evidence: { startsWith: runTag } } } });
    await prisma.xpEvent.deleteMany({ where: { evidence: { startsWith: runTag } } });
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  it('gives growth the real notifications service, not a stand-in', () => {
    expect(moduleRef.get(NOTIFICATIONS)).toBeInstanceOf(NotificationsService);
  });

  it('writes an "XP decisions" notice for the user in the same transaction as the decision', async () => {
    const id = await pendingEvent();
    const reason = `${runTag} not a sprint`;

    await review.decide({ workspaceId, eventId: id, pmId: PM, toStatus: 'REJECTED', reason });

    const rows = await prisma.notification.findMany({ where: { message: { contains: runTag } } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: USER, pmId: null, category: 'XP decisions', readAt: null });
    expect(rows[0]?.message).toContain(reason);
  });

  it('rolls the decision back when the notice cannot be written', async () => {
    const id = await pendingEvent();
    vi.spyOn(notifications, 'notifyUser').mockRejectedValueOnce(new Error('bell down'));

    await expect(
      review.decide({ workspaceId, eventId: id, pmId: PM, toStatus: 'REJECTED', reason: `${runTag} no` }),
    ).rejects.toThrow('bell down');

    expect((await prisma.xpEvent.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
    expect(await prisma.xpReview.count({ where: { xpEventId: id } })).toBe(0);
    expect(await prisma.notification.count({ where: { message: { contains: runTag } } })).toBe(0);
  });
});
