import type { PrismaService } from '../../../prisma/prisma.service.js';
import { FakeLevelsPort } from '../testing/fake-levels-port.js';
import { FakeNotificationPort } from '../testing/fake-notification-port.js';
import { FakeUserDirectory } from '../testing/fake-user-directory.js';
import { FakeXpLedger } from '../testing/fake-xp-ledger.js';
import { DEFAULT_RULES, FakeXpRules } from '../testing/fake-xp-rules.js';
import { RewardService } from './reward.service.js';

// Org time is Dhaka (UTC+6): 10:00 Dhaka = 04:00 UTC.
const WS = 'ws-1';
const USER = 'BS23001';
const at = (utc: string) => new Date(`2026-11-18T${utc}:00Z`);

function setup() {
  const ledger = new FakeXpLedger();
  const rules = new FakeXpRules();
  const users = new FakeUserDirectory();
  users.add(USER, 'BS23002');
  const notices = new FakeNotificationPort();
  const tx = { $executeRaw: async () => 0 }; // the per-user lock
  const prisma = { $transaction: async (work: (t: typeof tx) => unknown) => work(tx) } as unknown as PrismaService;
  const reward = new RewardService(ledger, rules, users, new FakeLevelsPort(notices), prisma);
  return { ledger, rules, users, notices, reward };
}

describe('RewardService.recordSprint', () => {
  it('awards one on-time-sprint event at once for a submission before the cutoff', async () => {
    const { reward, ledger } = setup();
    const out = await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('03:59') }); // 09:59
    expect(out.created).toBe(true);
    expect(out.skipped).toBeUndefined();
    expect(ledger.events).toHaveLength(1);
    expect(ledger.events[0]).toMatchObject({
      userId: USER,
      source: 'ON_TIME_SPRINT',
      amount: DEFAULT_RULES.onTimeSprint,
      key: `sprint:${USER}:2026-11-18`,
      status: 'AWARDED',
    });
    expect(await ledger.awardedTotal(USER)).toBe(DEFAULT_RULES.onTimeSprint);
    expect(ledger.events[0]?.occurredOn.toISOString()).toBe('2026-11-18T00:00:00.000Z');
  });

  it('announces a level once when the sprint XP crosses it, and not when reported again', async () => {
    const { reward, rules, notices } = setup();
    rules.values = { ...rules.values, onTimeSprint: 250 }; // exactly the Builder threshold
    await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('03:00') });
    await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('03:10') });
    expect(notices.userNotices.map((n) => n.category)).toEqual(['Level up']);
  });

  it('creates no event at exactly 10:00 or after (strictly before)', async () => {
    const { reward, ledger } = setup();
    const atCutoff = await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('04:00') });
    const after = await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('04:01') });
    expect(atCutoff).toMatchObject({ created: false, skipped: 'LATE' });
    expect(after).toMatchObject({ created: false, skipped: 'LATE' });
    expect(ledger.events).toHaveLength(0);
  });

  it('follows a changed cutoff', async () => {
    const { reward, rules, ledger } = setup();
    rules.values = { ...rules.values, sprintCutoff: '11:00' };
    await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('04:30') }); // 10:30 Dhaka
    expect(ledger.events).toHaveLength(1);
  });

  it('reads the amount from the rules when the event is created', async () => {
    const { reward, rules, ledger } = setup();
    await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('03:00') });
    rules.values = { ...rules.values, onTimeSprint: 30 };
    await reward.recordSprint({ workspaceId: WS, userId: 'BS23002', submittedAt: at('03:00') });
    expect(ledger.events.map((e) => e.amount)).toEqual([20, 30]); // the earlier event keeps 20
  });

  it('creates one event when the same sprint is reported twice', async () => {
    const { reward, ledger } = setup();
    const first = await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('03:00') });
    const second = await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('03:10') });
    expect(first.created).toBe(true);
    expect(second).toMatchObject({ created: false, eventId: first.eventId });
    expect(ledger.events).toHaveLength(1);
  });

  it('uses the Dhaka day for the key, not the UTC day', async () => {
    const { reward, ledger } = setup();
    // 18:30 UTC on the 17th is 00:30 on the 18th in Dhaka: before the cutoff, day = 18th.
    await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: new Date('2026-11-17T18:30:00Z') });
    expect(ledger.events[0]?.key).toBe(`sprint:${USER}:2026-11-18`);
  });

  it('creates nothing for an unknown or archived user', async () => {
    const { reward, ledger } = setup();
    const out = await reward.recordSprint({ workspaceId: WS, userId: 'BS99999', submittedAt: at('03:00') });
    expect(out).toMatchObject({ created: false, skipped: 'UNKNOWN_USER' });
    expect(ledger.events).toHaveLength(0);
  });
});

describe('RewardService.recordVerifiedModule', () => {
  const base = { workspaceId: WS, userId: USER, occurredAt: at('05:00') };

  it('awards one module event at once for a completed module', async () => {
    const { reward, ledger } = setup();
    const out = await reward.recordVerifiedModule({ ...base, moduleId: 'm1', moduleTitle: 'Arrays', mastered: true });
    expect(out.created).toBe(true);
    expect(ledger.events).toHaveLength(1);
    expect(ledger.events[0]).toMatchObject({
      source: 'VERIFIED_MODULE',
      amount: DEFAULT_RULES.verifiedModule,
      key: `module:${USER}:m1`,
      evidence: 'Module completed: Arrays',
      status: 'AWARDED',
    });
    expect(await ledger.awardedTotal(USER)).toBe(DEFAULT_RULES.verifiedModule);
    expect(ledger.events[0]?.occurredOn.toISOString()).toBe('2026-11-18T00:00:00.000Z');
  });

  it('creates nothing when the module is not completed', async () => {
    const { reward, ledger } = setup();
    const out = await reward.recordVerifiedModule({ ...base, moduleId: 'm1', mastered: false });
    expect(out).toMatchObject({ created: false, skipped: 'NOT_MASTERED' });
    expect(ledger.events).toHaveLength(0);
  });

  describe('the daily cap', () => {
    it('awards three modules of 10 XP at once and sends the fourth to PM review as PENDING (cap 30)', async () => {
      const { reward, ledger } = setup();
      const outcomes = [];
      for (const moduleId of ['m1', 'm2', 'm3', 'm4']) {
        outcomes.push(await reward.recordVerifiedModule({ ...base, moduleId, mastered: true }));
      }
      expect(outcomes.map((o) => o.status)).toEqual(['AWARDED', 'AWARDED', 'AWARDED', 'PENDING']);
      expect(outcomes.every((o) => o.created)).toBe(true); // the module is still completed: the event exists
      expect(ledger.events.map((e) => e.status)).toEqual(['AWARDED', 'AWARDED', 'AWARDED', 'PENDING']);
      expect(ledger.events[3]).toMatchObject({ amount: DEFAULT_RULES.verifiedModule, key: `module:${USER}:m4` });
      expect(ledger.events[3]?.evidence).toContain('Module completed: m4');
      expect(ledger.events[3]?.evidence).toContain('Over the daily limit of 30 XP (30 XP already awarded that day)');
      expect(await ledger.awardedTotal(USER)).toBe(30);
    });

    it('keeps the whole event for review instead of splitting it when only part of it fits', async () => {
      const { reward, rules, ledger } = setup();
      rules.values = { ...rules.values, verifiedModule: 12, verifiedModuleDailyCap: 30 };
      for (const moduleId of ['m1', 'm2', 'm3']) {
        await reward.recordVerifiedModule({ ...base, moduleId, mastered: true });
      }
      expect(ledger.events.map((e) => [e.amount, e.status])).toEqual([[12, 'AWARDED'], [12, 'AWARDED'], [12, 'PENDING']]);
    });

    it('does not announce a level for the pending event', async () => {
      const { reward, rules, notices } = setup();
      rules.values = { ...rules.values, verifiedModule: 250, verifiedModuleDailyCap: 0 };
      await reward.recordVerifiedModule({ ...base, moduleId: 'm1', mastered: true });
      expect(notices.userNotices).toEqual([]);
    });

    it('counts each org day on its own', async () => {
      const { reward, ledger } = setup();
      for (const moduleId of ['m1', 'm2', 'm3', 'm4']) {
        await reward.recordVerifiedModule({ ...base, moduleId, mastered: true });
      }
      await reward.recordVerifiedModule({ ...base, moduleId: 'm5', mastered: true, occurredAt: new Date('2026-11-19T05:00:00Z') });
      expect(ledger.events.map((e) => e.status)).toEqual(['AWARDED', 'AWARDED', 'AWARDED', 'PENDING', 'AWARDED']);
    });

    it('counts only AWARDED module XP of the day: pending and other sources do not use up the cap', async () => {
      const { reward, ledger } = setup();
      for (const moduleId of ['m1', 'm2', 'm3', 'm4', 'm5']) {
        await reward.recordVerifiedModule({ ...base, moduleId, mastered: true });
      }
      await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('03:00') });
      expect(ledger.events.filter((e) => e.source === 'VERIFIED_MODULE').map((e) => e.status)).toEqual([
        'AWARDED', 'AWARDED', 'AWARDED', 'PENDING', 'PENDING',
      ]);
      expect(ledger.events.find((e) => e.source === 'ON_TIME_SPRINT')?.status).toBe('AWARDED');
    });

    it('follows a changed cap, and a raised cap lets the next module through', async () => {
      const { reward, rules, ledger } = setup();
      rules.values = { ...rules.values, verifiedModuleDailyCap: 10 };
      await reward.recordVerifiedModule({ ...base, moduleId: 'm1', mastered: true });
      await reward.recordVerifiedModule({ ...base, moduleId: 'm2', mastered: true });
      rules.values = { ...rules.values, verifiedModuleDailyCap: 20 };
      await reward.recordVerifiedModule({ ...base, moduleId: 'm3', mastered: true });
      expect(ledger.events.map((e) => e.status)).toEqual(['AWARDED', 'PENDING', 'AWARDED']);
    });

    it('creates one pending event when the over-cap module is reported twice', async () => {
      const { reward, ledger } = setup();
      for (const moduleId of ['m1', 'm2', 'm3', 'm4']) {
        await reward.recordVerifiedModule({ ...base, moduleId, mastered: true });
      }
      const again = await reward.recordVerifiedModule({ ...base, moduleId: 'm4', mastered: true });
      expect(again.created).toBe(false);
      expect(ledger.events).toHaveLength(4);
    });
  });

  it('creates one event when the same module is reported twice', async () => {
    const { reward, ledger } = setup();
    const first = await reward.recordVerifiedModule({ ...base, moduleId: 'm1', mastered: true });
    const again = await reward.recordVerifiedModule({ ...base, moduleId: 'm1', mastered: true });
    expect(again).toMatchObject({ created: false, eventId: first.eventId });
    expect(ledger.events).toHaveLength(1);
  });

  it('awards nothing a second time after a PM reversed the first event', async () => {
    const { reward, ledger } = setup();
    await reward.recordVerifiedModule({ ...base, moduleId: 'm1', mastered: true });
    const first = ledger.events[0];
    if (first) first.status = 'REVERSED';
    const again = await reward.recordVerifiedModule({ ...base, moduleId: 'm1', mastered: true });
    expect(again.created).toBe(false);
    expect(ledger.events).toHaveLength(1);
    expect(await ledger.awardedTotal(USER)).toBe(0);
  });

  it('announces a level once when the module XP crosses it, and not when reported again', async () => {
    const { reward, rules, notices } = setup();
    rules.values = { ...rules.values, verifiedModule: 250, verifiedModuleDailyCap: 250 }; // exactly the Builder threshold, within the cap
    await reward.recordVerifiedModule({ ...base, moduleId: 'm1', mastered: true });
    await reward.recordVerifiedModule({ ...base, moduleId: 'm1', mastered: true });
    expect(notices.userNotices.map((n) => n.category)).toEqual(['Level up']);
  });

  it('creates nothing for an unknown user', async () => {
    const { reward, ledger } = setup();
    const out = await reward.recordVerifiedModule({ ...base, userId: 'BS99999', moduleId: 'm1', mastered: true });
    expect(out.skipped).toBe('UNKNOWN_USER');
    expect(ledger.events).toHaveLength(0);
  });
});

describe('RewardService.recordFinalAssessment', () => {
  const base = { workspaceId: WS, userId: USER, occurredAt: at('05:00') };

  it('awards one course-final event at once, keyed by the final assessment', async () => {
    const { reward, ledger } = setup();
    await reward.recordFinalAssessment({ ...base, finalAssessmentId: 'fa-9', mastered: true });
    expect(ledger.events).toHaveLength(1);
    expect(ledger.events[0]).toMatchObject({
      source: 'FINAL_ASSESSMENT',
      amount: DEFAULT_RULES.finalAssessment,
      key: `final:${USER}:fa-9`,
      status: 'AWARDED',
    });
    expect(ledger.events[0]?.attemptId).toBeUndefined();
    expect(await ledger.awardedTotal(USER)).toBe(DEFAULT_RULES.finalAssessment);
  });

  it('creates nothing when not mastered, and one event when reported twice', async () => {
    const { reward, ledger } = setup();
    const no = await reward.recordFinalAssessment({ ...base, finalAssessmentId: 'fa-9', mastered: false });
    expect(no.skipped).toBe('NOT_MASTERED');
    await reward.recordFinalAssessment({ ...base, finalAssessmentId: 'fa-9', mastered: true });
    await reward.recordFinalAssessment({ ...base, finalAssessmentId: 'fa-9', mastered: true });
    expect(ledger.events).toHaveLength(1);
  });

  it('keeps one event per learner and course final: another final gets its own', async () => {
    const { reward, ledger } = setup();
    await reward.recordFinalAssessment({ ...base, finalAssessmentId: 'fa-9', mastered: true });
    await reward.recordFinalAssessment({ ...base, finalAssessmentId: 'fa-10', mastered: true });
    expect(ledger.events.map((e) => e.key)).toEqual([`final:${USER}:fa-9`, `final:${USER}:fa-10`]);
  });

  it('announces a level once when the course-final XP crosses it', async () => {
    const { reward, rules, notices } = setup();
    rules.values = { ...rules.values, finalAssessment: 250 };
    await reward.recordFinalAssessment({ ...base, finalAssessmentId: 'fa-9', mastered: true });
    await reward.recordFinalAssessment({ ...base, finalAssessmentId: 'fa-9', mastered: true });
    expect(notices.userNotices.map((n) => n.category)).toEqual(['Level up']);
  });

  it('creates nothing for an unknown or archived user', async () => {
    const { reward, ledger } = setup();
    const out = await reward.recordFinalAssessment({ ...base, userId: 'BS99999', finalAssessmentId: 'fa-9', mastered: true });
    expect(out).toMatchObject({ created: false, skipped: 'UNKNOWN_USER' });
    expect(ledger.events).toHaveLength(0);
  });
});

describe('RewardService: no other sources', () => {
  it('never creates a streak-milestone or manual event on its own', async () => {
    const { reward, ledger } = setup();
    await reward.recordSprint({ workspaceId: WS, userId: USER, submittedAt: at('03:00') });
    await reward.recordVerifiedModule({ workspaceId: WS, userId: USER, moduleId: 'm', mastered: true, occurredAt: at('05:00') });
    await reward.recordFinalAssessment({ workspaceId: WS, userId: USER, finalAssessmentId: 'fa', mastered: true, occurredAt: at('05:00') });
    const sources = new Set(ledger.events.map((e) => e.source));
    expect([...sources].sort()).toEqual(['FINAL_ASSESSMENT', 'ON_TIME_SPRINT', 'VERIFIED_MODULE']);
  });
});
