import type { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import type { XpStatus } from '../../../../../src/generated/prisma/enums.js';
import { FakeLevelsPort } from '../../../../support/modules/growth-core/testing/fake-levels-port.js';
import { FakeNotificationPort } from '../../../../support/modules/growth-core/testing/fake-notification-port.js';
import { FakeUserDirectory } from '../../../../support/modules/growth-core/testing/fake-user-directory.js';
import { FakeXpLedger } from '../../../../support/modules/growth-core/testing/fake-xp-ledger.js';
import { FakeXpRules } from '../../../../support/modules/growth-core/testing/fake-xp-rules.js';
import { RewardService } from '../../../../../src/modules/growth-core/xp/reward.service.js';
import type { XpLedger } from '../../../../../src/modules/growth-core/xp/xp-ledger.types.js';
import { XpReviewService } from '../../../../../src/modules/growth-core/xp/xp-review.service.js';

const WS = 'ws-1';
const USER = 'BS23001';

interface Row {
  id: string;
  workspaceId: string;
  userId: string;
  status: XpStatus;
  amount: number;
  reason: string | null;
}

/** The review service on an in-memory event table: the same reads and writes it makes in its transaction. */
function setup(multiplier = 1) {
  const events = new Map<string, Row>();
  const reviews: { reason: string; fromStatus: string; toStatus: string }[] = [];
  const tx = {
    $executeRaw: async () => 0,
    xpEvent: {
      findFirst: async ({ where }: { where: { id: string; workspaceId: string } }) => {
        const e = events.get(where.id);
        return e && e.workspaceId === where.workspaceId ? { userId: e.userId } : null;
      },
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => ({ ...(events.get(where.id) as Row) }),
      updateMany: async ({ where, data }: { where: { id: string; status: XpStatus }; data: Partial<Row> }) => {
        const e = events.get(where.id);
        if (!e || e.status !== where.status) return { count: 0 };
        Object.assign(e, data);
        return { count: 1 };
      },
    },
    xpReview: { create: async ({ data }: { data: { reason: string; fromStatus: string; toStatus: string } }) => void reviews.push(data) },
  };
  const prisma = { $transaction: async (work: (t: typeof tx) => unknown) => work(tx) } as unknown as PrismaService;
  const ledger = {
    awardedTotal: async (userId: string) =>
      [...events.values()].filter((e) => e.userId === userId && e.status === 'AWARDED').reduce((sum, e) => sum + e.amount, 0),
  } as unknown as XpLedger;
  const rules = new FakeXpRules();
  rules.values = { ...rules.values, pmReviewMultiplier: multiplier };
  const notices = new FakeNotificationPort();
  const review = new XpReviewService(prisma, notices, ledger, new FakeLevelsPort(notices), rules);
  const add = (id: string, status: XpStatus, amount: number) =>
    events.set(id, { id, workspaceId: WS, userId: USER, status, amount, reason: null });
  const decide = (eventId: string, toStatus: XpStatus, reason = 'Looks good') =>
    review.decide({ workspaceId: WS, eventId, pmId: 'PM001', toStatus, reason });
  return { events, reviews, notices, add, decide, rules };
}

describe('XpReviewService.decide: the PM review multiplier', () => {
  it('awards a pending kudos event of 5 as 8 with a multiplier of 1.5, and records base, multiplier and result', async () => {
    const { add, decide, events, reviews, notices } = setup(1.5);
    add('k1', 'PENDING', 5);
    const result = await decide('k1', 'AWARDED', 'Verified');
    expect(result).toMatchObject({ eventId: 'k1', fromStatus: 'PENDING', toStatus: 'AWARDED', amount: 8, baseAmount: 5, multiplier: 1.5 });
    expect(events.get('k1')).toMatchObject({ status: 'AWARDED', amount: 8, reason: 'Verified (base 5 XP × 1.5 = 8 XP)' });
    expect(reviews).toEqual([{ reason: 'Verified (base 5 XP × 1.5 = 8 XP)', fromStatus: 'PENDING', toStatus: 'AWARDED', workspaceId: WS, xpEventId: 'k1', reviewerId: 'PM001' }]);
    expect(notices.userNotices[0]?.message).toBe('XP awarded: Verified (base 5 XP × 1.5 = 8 XP)');
  });

  it('counts the multiplied amount in the total (and so in the level), not the base amount', async () => {
    const { add, decide, events } = setup(2);
    add('k1', 'PENDING', 5);
    add('k2', 'AWARDED', 100);
    await decide('k1', 'AWARDED');
    const total = [...events.values()].filter((e) => e.status === 'AWARDED').reduce((sum, e) => sum + e.amount, 0);
    expect(total).toBe(110);
  });

  it('also multiplies held XP and module XP that went over the daily cap', async () => {
    const { add, decide, events } = setup(1.5);
    add('held', 'HELD', 5);
    add('module', 'PENDING', 10);
    await decide('held', 'AWARDED');
    await decide('module', 'AWARDED');
    expect([events.get('held')?.amount, events.get('module')?.amount]).toEqual([8, 15]);
  });

  it('with the default multiplier of 1 the amount and the reason are saved as they are', async () => {
    const { add, decide, events } = setup(1);
    add('k1', 'PENDING', 5);
    const result = await decide('k1', 'AWARDED', 'Verified');
    expect(result).toMatchObject({ amount: 5, baseAmount: 5, multiplier: 1 });
    expect(events.get('k1')).toMatchObject({ amount: 5, reason: 'Verified' });
  });

  it('gives at least 1 XP even when the multiplier is 0', async () => {
    const { add, decide, events } = setup(0);
    add('k1', 'PENDING', 5);
    await decide('k1', 'AWARDED');
    expect(events.get('k1')?.amount).toBe(1);
  });

  it('does not multiply a hold, a rejection or a reversal', async () => {
    const { add, decide, events } = setup(3);
    add('a', 'PENDING', 5);
    add('b', 'PENDING', 5);
    add('c', 'AWARDED', 20);
    expect(await decide('a', 'HELD')).toMatchObject({ amount: 5, multiplier: 1 });
    expect(await decide('b', 'REJECTED')).toMatchObject({ amount: 5, multiplier: 1 });
    expect(await decide('c', 'REVERSED')).toMatchObject({ amount: 20, multiplier: 1 });
    expect([events.get('a')?.amount, events.get('b')?.amount, events.get('c')?.amount]).toEqual([5, 5, 20]);
  });

  it('never multiplies XP that was awarded at once: it cannot be awarded again, and reversing it keeps its amount', async () => {
    const { add, decide, events } = setup(3);
    add('sprint', 'AWARDED', 20);
    await expect(decide('sprint', 'AWARDED')).rejects.toMatchObject({ code: 'BAD_TRANSITION' });
    expect(events.get('sprint')).toMatchObject({ amount: 20, status: 'AWARDED' });
  });

  it('reads the multiplier when the PM decides, so a later change applies to later awards only', async () => {
    const { add, decide, events, rules } = setup(1.5);
    add('first', 'PENDING', 5);
    add('second', 'PENDING', 5);
    await decide('first', 'AWARDED');
    rules.values = { ...rules.values, pmReviewMultiplier: 2 };
    await decide('second', 'AWARDED');
    expect([events.get('first')?.amount, events.get('second')?.amount]).toEqual([8, 10]);
  });
});

describe('XP awarded at once is never multiplied', () => {
  it('a sprint, a module within the cap, a course final and a streak milestone keep their amounts whatever the multiplier is', async () => {
    const ledger = new FakeXpLedger();
    const rules = new FakeXpRules();
    rules.values = { ...rules.values, pmReviewMultiplier: 3 };
    const users = new FakeUserDirectory();
    users.add(USER);
    const notices = new FakeNotificationPort();
    const tx = { $executeRaw: async () => 0 };
    const prisma = { $transaction: async (work: (t: typeof tx) => unknown) => work(tx) } as unknown as PrismaService;
    const reward = new RewardService(ledger, rules, users, new FakeLevelsPort(notices), prisma);
    await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: new Date('2026-11-18T03:00:00Z') });
    await reward.recordVerifiedModule({ workspaceId: WS, userId: USER, moduleId: 'm1', mastered: true, occurredAt: new Date('2026-11-18T05:00:00Z') });
    await reward.recordFinalAssessment({ workspaceId: WS, userId: USER, finalAssessmentId: 'fa', mastered: true, occurredAt: new Date('2026-11-18T05:00:00Z') });
    const days = ['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'];
    await reward.recordStreakMilestones({ workspaceId: WS, userId: USER, runDays: days, asOf: '2026-11-19' });
    expect(ledger.events.map((e) => [e.source, e.amount, e.status])).toEqual([
      ['ON_TIME_SPRINT', 20, 'AWARDED'],
      ['VERIFIED_MODULE', 10, 'AWARDED'],
      ['FINAL_ASSESSMENT', 40, 'AWARDED'],
      ['STREAK_MILESTONE', 25, 'AWARDED'],
    ]);
  });
});
