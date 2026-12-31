import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { validateEnv } from '../../../../src/config/env.validation.js';
import { PrismaModule } from '../../../../src/prisma/prisma.module.js';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { GrowthCoreModule } from '../../../../src/modules/growth-core/growth-core.module.js';
import { BadgesService } from '../../../../src/modules/growth-core/badges/badges.service.js';
import { LevelsService } from '../../../../src/modules/growth-core/levels/levels.service.js';
import { LEVELS } from '../../../../src/modules/growth-core/ports/levels.port.js';
import { StreakService } from '../../../../src/modules/growth-core/streak/streak.service.js';
import { parseDay } from '../../../../src/modules/growth-core/time/org-time.js';
import { ensureTestJwtSecrets } from '../../../support/modules/growth-core/testing/test-env.js';
import { RewardService } from '../../../../src/modules/growth-core/xp/reward.service.js';
import { XpAdjustmentService } from '../../../../src/modules/growth-core/xp/xp-adjustment.service.js';
import { XpLedgerService } from '../../../../src/modules/growth-core/xp/xp-ledger.service.js';
import { XpReviewService } from '../../../../src/modules/growth-core/xp/xp-review.service.js';

// Proves the Nest wiring works with the real database: GrowthCoreModule builds, the services
// resolve their dependencies, and a reported sprint becomes one awarded XP event.
// Run: pnpm --filter api test:e2e (needs infra:up, db:deploy, db:seed).

ensureTestJwtSecrets(); // the module imports the IdentityModule, which needs JWT secrets to start

describe('GrowthCoreModule (wired, real database)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let reward: RewardService;
  let ledger: XpLedgerService;
  let workspaceId: string;
  const dayKey = '2031-06-02';
  // Its own workspace and user: the sprint XP is awarded, so it must not change totals that
  // other spec files (run in parallel) compare on the seeded users.
  const tag = randomUUID().slice(0, 8);
  const userId = `W${tag}`;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }), PrismaModule, GrowthCoreModule],
    }).compile();
    prisma = moduleRef.get(PrismaService);
    reward = moduleRef.get(RewardService);
    ledger = moduleRef.get(XpLedgerService);
    workspaceId = (await prisma.workspace.create({ data: { name: 'Module wiring test', slug: `wiring-${tag}` } })).id;
    await prisma.xpRule.create({ data: { workspaceId } });
    await prisma.user.create({
      data: {
        userId,
        workspaceId,
        email: `${userId.toLowerCase()}@x.invalid`,
        name: 'Module wiring test',
        resource: 'TRAINEE',
        pmId: 'PM001',
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: parseDay('2031-01-01'),
      },
    });
  });

  afterEach(async () => {
    await prisma.notification.deleteMany({ where: { workspaceId } });
    await prisma.xpEvent.deleteMany({ where: { workspaceId } });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.xpRule.deleteMany({ where: { workspaceId } });
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await moduleRef.close();
  });

  it('turns an on-time sprint into one awarded event, once, using the default rule', async () => {
    const submittedAt = new Date(`${dayKey}T03:30:00Z`); // 09:30 Dhaka, before the 10:00 cutoff
    const first = await reward.recordSprint({ workspaceId, userId, submittedAt });
    const again = await reward.recordSprint({ workspaceId, userId, submittedAt });

    expect(first.created).toBe(true);
    expect(again).toMatchObject({ created: false, eventId: first.eventId });

    const rows = await prisma.xpEvent.findMany({ where: { workspaceId, key: `sprint:${userId}:${dayKey}` } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'ON_TIME_SPRINT', status: 'AWARDED', amount: 20, userId });
  });

  it('resolves the adjustment and review services with their dependencies', () => {
    expect(moduleRef.get(XpAdjustmentService)).toBeInstanceOf(XpAdjustmentService);
    expect(moduleRef.get(XpReviewService)).toBeInstanceOf(XpReviewService);
    expect(moduleRef.get(LEVELS)).toBeInstanceOf(LevelsService); // the IF-02 token points at the real service
    expect(moduleRef.get(StreakService)).toBeInstanceOf(StreakService);
    expect(moduleRef.get(BadgesService)).toBeInstanceOf(BadgesService);
  });

  it('creates nothing for a late sprint', async () => {
    const result = await reward.recordSprint({ workspaceId, userId, submittedAt: new Date(`${dayKey}T04:00:00Z`) });
    expect(result).toMatchObject({ created: false, skipped: 'LATE' });
    expect(await prisma.xpEvent.count({ where: { workspaceId, key: `sprint:${userId}:${dayKey}` } })).toBe(0);
  });

  it('creates nothing for a user that does not exist', async () => {
    const result = await reward.recordSprint({ workspaceId, userId: 'BS99999', submittedAt: new Date(`${dayKey}T03:00:00Z`) });
    expect(result.skipped).toBe('UNKNOWN_USER');
  });

  it('an on-time sprint counts toward the total at once', async () => {
    const before = await ledger.awardedTotal(userId);
    await reward.recordSprint({ workspaceId, userId, submittedAt: new Date(`${dayKey}T03:30:00Z`) });
    expect(await ledger.awardedTotal(userId)).toBe(before + 20);
  });
});
