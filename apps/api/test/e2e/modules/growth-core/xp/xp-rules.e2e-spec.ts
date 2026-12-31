import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { FakeLevelsPort } from '../../../../support/modules/growth-core/testing/fake-levels-port.js';
import { FakeNotificationPort } from '../../../../support/modules/growth-core/testing/fake-notification-port.js';
import { createTestPrisma } from '../../../../support/modules/growth-core/testing/test-db.js';
import { parseDay } from '../../../../../src/modules/growth-core/time/org-time.js';
import { RewardService } from '../../../../../src/modules/growth-core/xp/reward.service.js';
import { PrismaUserDirectory } from '../../../../../src/modules/growth-core/xp/prisma-user-directory.js';
import { XpLedgerService } from '../../../../../src/modules/growth-core/xp/xp-ledger.service.js';
import { XpRulesService } from '../../../../../src/modules/growth-core/xp/xp-rules.service.js';

// Needs the local database (pnpm infra:up, db:deploy). Run: pnpm --filter api test:e2e
// Editing rules changes a whole workspace, so this file uses its OWN temporary workspace with
// its own XpRule row and one temporary user, never the seeded workspace. All removed afterwards.

describe('XpRulesService update (database)', () => {
  const tag = randomUUID().slice(0, 8);
  const USER = `TRULE${tag}`;
  let prisma: PrismaService;
  let rules: XpRulesService;
  let workspaceId: string;

  beforeAll(async () => {
    prisma = createTestPrisma();
    rules = new XpRulesService(prisma);
    workspaceId = (await prisma.workspace.create({ data: { name: 'Rules test', slug: `t-rules-${tag}` } })).id;
    await prisma.xpRule.create({ data: { workspaceId } }); // column defaults
    await prisma.user.create({
      data: {
        userId: USER,
        workspaceId,
        email: `${USER.toLowerCase()}@rules-test.invalid`,
        name: 'Rules test user',
        resource: 'TRAINEE',
        pmId: 'PM001',
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: parseDay('2031-01-01'),
      },
    });
  });

  afterAll(async () => {
    await prisma.xpEvent.deleteMany({ where: { workspaceId } });
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.xpRule.deleteMany({ where: { workspaceId } });
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  it('reads every rule with the defaults', async () => {
    const all = await rules.getAll(workspaceId);
    expect(all).toMatchObject({
      onTimeSprint: 20,
      verifiedModule: 10,
      finalAssessment: 40,
      kudos: 5,
      pmReviewMultiplier: 1,
      sprintCutoff: '10:00',
      updatedById: null,
    });
  });

  it('saves an edit, records the PM, and leaves the other rules alone', async () => {
    const after = await rules.update(workspaceId, 'PM001', { onTimeSprint: 35, pmReviewMultiplier: 1.5, sprintCutoff: '09:30' });
    expect(after).toMatchObject({ onTimeSprint: 35, pmReviewMultiplier: 1.5, sprintCutoff: '09:30', updatedById: 'PM001', kudos: 5 });
    expect(await rules.getAll(workspaceId)).toEqual(after);
    expect(await rules.get(workspaceId)).toMatchObject({ onTimeSprint: 35, sprintCutoff: '09:30' });
  });

  it('refuses a bad edit (RULE_VALUE) and changes nothing', async () => {
    const before = await rules.getAll(workspaceId);
    await expect(rules.update(workspaceId, 'PM001', { onTimeSprint: -5, kudos: 9 })).rejects.toMatchObject({ code: 'RULE_VALUE' });
    await expect(rules.update(workspaceId, 'PM001', { sprintCutoff: '25:00' })).rejects.toMatchObject({ code: 'RULE_VALUE' });
    expect(await rules.getAll(workspaceId)).toEqual(before);
  });

  it('creates the default row for a workspace that has none: one row, even with concurrent reads', async () => {
    const bare = (await prisma.workspace.create({ data: { name: 'Rules bare', slug: `t-rules-bare-${tag}` } })).id;
    try {
      await prisma.pm.create({ data: { pmId: `TRB${tag}`, workspaceId: bare, email: `trb-${tag}@rules-test.invalid`, name: 'Bare PM' } });
      const [one, two, three] = await Promise.all([rules.getAll(bare), rules.get(bare), rules.getAll(bare)]);
      expect(one).toMatchObject({ onTimeSprint: 20, kudos: 5, kudosSendLimitPerWeek: 3, pmReviewMultiplier: 1 });
      expect(two).toMatchObject({ onTimeSprint: 20, sprintCutoff: '10:00' });
      expect(three).toEqual(one);
      const found = await prisma.xpRule.findMany({ where: { workspaceId: bare } });
      expect(found).toHaveLength(1);
      expect(found[0]!.updatedById).toBe(`TRB${tag}`); // no PM triggered it, so the workspace's earliest PM
    } finally {
      await prisma.xpRule.deleteMany({ where: { workspaceId: bare } });
      await prisma.pm.deleteMany({ where: { workspaceId: bare } });
      await prisma.workspace.delete({ where: { id: bare } });
    }
  });

  it('records the PM who triggered the creation, and update works on a workspace with no row', async () => {
    const bare = (await prisma.workspace.create({ data: { name: 'Rules bare 2', slug: `t-rules-bare2-${tag}` } })).id;
    try {
      const edited = await rules.update(bare, 'PM001', { kudos: 7 });
      expect(edited).toMatchObject({ kudos: 7, updatedById: 'PM001' });
      expect(await prisma.xpRule.count({ where: { workspaceId: bare } })).toBe(1);
    } finally {
      await prisma.xpRule.deleteMany({ where: { workspaceId: bare } });
      await prisma.workspace.delete({ where: { id: bare } });
    }
  });

  it('a new amount only applies to FUTURE events: the earlier event keeps its amount', async () => {
    const ledger = new XpLedgerService(prisma);
    const reward = new RewardService(ledger, rules, new PrismaUserDirectory(prisma), new FakeLevelsPort(new FakeNotificationPort()), prisma);
    await rules.update(workspaceId, 'PM001', { onTimeSprint: 20, sprintCutoff: '10:00' });
    await reward.recordSprint({ workspaceId, userId: USER, submittedAt: new Date('2031-09-01T03:00:00Z') }); // 09:00 Dhaka
    await rules.update(workspaceId, 'PM001', { onTimeSprint: 50 });
    await reward.recordSprint({ workspaceId, userId: USER, submittedAt: new Date('2031-09-02T03:00:00Z') });

    const events = await prisma.xpEvent.findMany({ where: { workspaceId, userId: USER }, orderBy: { occurredOn: 'asc' } });
    expect(events.map((e) => e.amount)).toEqual([20, 50]);
  });

  it('a sprint is paid in full whatever the cap, the multiplier, the alert and the milestone are set to: they apply to other XP', async () => {
    const ledger = new XpLedgerService(prisma);
    const reward = new RewardService(ledger, rules, new PrismaUserDirectory(prisma), new FakeLevelsPort(new FakeNotificationPort()), prisma);
    await rules.update(workspaceId, 'PM001', { onTimeSprint: 20 });
    await rules.update(workspaceId, 'PM001', {
      pmReviewMultiplier: 3,
      engagementDropAlertPct: 5,
      verifiedModuleDailyCap: 0,
      streakMilestone: 999,
      streakMilestoneDays: 1,
    });
    const before = await prisma.xpEvent.count({ where: { workspaceId } });
    const out = await reward.recordSprint({ workspaceId, userId: USER, submittedAt: new Date('2031-09-03T03:00:00Z') });
    const row = await prisma.xpEvent.findUniqueOrThrow({ where: { id: out.eventId as string } });
    expect(row).toMatchObject({ amount: 20, status: 'AWARDED' }); // not multiplied, not capped, no streak XP
    expect(await prisma.xpEvent.count({ where: { workspaceId } })).toBe(before + 1);
    await rules.update(workspaceId, 'PM001', { pmReviewMultiplier: 1, engagementDropAlertPct: 30, verifiedModuleDailyCap: 30, streakMilestone: 25, streakMilestoneDays: 5 });
  });

  it('module XP over the daily cap is saved PENDING with its full amount, and the cap follows the rule', async () => {
    const reward = new RewardService(new XpLedgerService(prisma), rules, new PrismaUserDirectory(prisma), new FakeLevelsPort(new FakeNotificationPort()), prisma);
    await rules.update(workspaceId, 'PM001', { verifiedModule: 10, verifiedModuleDailyCap: 20 });
    const at = new Date('2031-10-05T05:00:00Z');
    for (const moduleId of ['cap-a', 'cap-b', 'cap-c']) {
      await reward.recordVerifiedModule({ workspaceId, userId: USER, moduleId, mastered: true, occurredAt: at });
    }
    const events = await prisma.xpEvent.findMany({ where: { workspaceId, userId: USER, source: 'VERIFIED_MODULE' }, orderBy: { key: 'asc' } });
    expect(events.map((e) => [e.key.split(':')[2], e.amount, e.status])).toEqual([['cap-a', 10, 'AWARDED'], ['cap-b', 10, 'AWARDED'], ['cap-c', 10, 'PENDING']]);
    expect(events[2]?.evidence).toContain('Over the daily limit of 20 XP');
    await rules.update(workspaceId, 'PM001', { verifiedModule: 10, verifiedModuleDailyCap: 30 });
  });
});
