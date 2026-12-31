import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { FakeNotificationPort } from '../../../../support/modules/growth-core/testing/fake-notification-port.js';
import { FakeXpLedger } from '../../../../support/modules/growth-core/testing/fake-xp-ledger.js';
import { FakeXpRules } from '../../../../support/modules/growth-core/testing/fake-xp-rules.js';
import { parseDay } from '../../../../../src/modules/growth-core/time/org-time.js';
import { EngagementDropAlertService } from '../../../../../src/modules/growth-core/alerts/engagement-drop-alert.service.js';

// Org time is Dhaka (UTC+6). Monday 2026-12-21 00:10 Dhaka = Sunday 2026-12-20 18:10 UTC.
const MONDAY = new Date('2026-12-20T18:10:00Z');
const TUESDAY = new Date('2026-12-21T18:10:00Z');
const WS = 'ws-1';
// Last full week: Mon 14 to Sun 20 Dec. The week before: Mon 7 to Sun 13 Dec.
const LAST = '2026-12-16'; // a day inside the last full week
const BEFORE = '2026-12-09'; // a day inside the week before
const LAST_MONDAY = '2026-12-14'; // the Monday of the last full week: it is in the notice link

function setup(options: { pms?: string[]; users?: { userId: string; name: string; archivedAt?: Date | null }[] } = {}) {
  const ledger = new FakeXpLedger();
  const rules = new FakeXpRules();
  const notices = new FakeNotificationPort();
  const pms = (options.pms ?? ['PM001', 'PM002']).map((pmId) => ({ pmId, workspaceId: WS }));
  const users = (options.users ?? [{ userId: 'BS23001', name: 'Amina Rahman' }, { userId: 'BS23002', name: 'Rafi Khan' }]).map((u) => ({
    archivedAt: null,
    workspaceId: WS,
    ...u,
  }));
  const saved: { workspaceId: string; category: string; link: string; pmId: string }[] = [];
  const db = {
    workspace: { findMany: async ({ where }: { where: { id?: string } }) => (!where.id || where.id === WS ? [{ id: WS }] : []) },
    pm: { findMany: async ({ where }: { where: { workspaceId: string } }) => pms.filter((p) => p.workspaceId === where.workspaceId) },
    user: {
      findMany: async ({ where }: { where: { workspaceId: string; archivedAt: null } }) =>
        users.filter((u) => u.workspaceId === where.workspaceId && u.archivedAt === where.archivedAt),
    },
    notification: {
      findMany: async ({ where }: { where: { category: string; link: string; pmId: { in: string[] } } }) =>
        saved.filter((n) => n.category === where.category && n.link === where.link && where.pmId.in.includes(n.pmId)),
    },
    $executeRaw: async () => 0,
    $transaction: async <T>(work: (tx: unknown) => Promise<T>) => work(db),
  };
  // Every notice the fake port records is also "saved", as the real port writes a Notification row.
  const port = {
    notifyUser: notices.notifyUser.bind(notices),
    notifyPm: async (tx: never, notice: Parameters<typeof notices.notifyPm>[1]) => {
      await notices.notifyPm(tx, notice);
      saved.push({ workspaceId: notice.workspaceId, category: notice.category, link: notice.link ?? '', pmId: notice.pmId });
    },
  };
  const service = new EngagementDropAlertService(db as unknown as PrismaService, ledger, rules, port);
  const xp = (userId: string, day: string, amount: number, key = `${userId}:${day}:${amount}`) =>
    ledger.createEvent({ workspaceId: WS, userId, source: 'ON_TIME_SPRINT', amount, key, evidence: 'e', occurredOn: parseDay(day), status: 'AWARDED' });
  return { service, ledger, rules, notices, saved, xp };
}

describe('EngagementDropAlertService.runWeekly', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('tells every PM once when a trainee earned 30% less XP than the week before', async () => {
    const { service, notices, xp } = setup();
    await xp('BS23001', BEFORE, 100);
    await xp('BS23001', LAST, 70); // exactly 30% less
    const result = await service.runWeekly(MONDAY);
    expect(result).toEqual({ checked: 2, alerted: 1, notices: 2, failed: 0 });
    expect(notices.pmNotices.map((n) => n.pmId)).toEqual(['PM001', 'PM002']);
    expect(notices.pmNotices[0]).toMatchObject({
      workspaceId: WS,
      category: 'Engagement drop',
      title: 'Engagement drop: Amina Rahman',
      message: 'Amina Rahman earned 70 XP last week, down from 100 XP the week before (30% less).',
      link: `/pm/gamification?tab=trainees&trainee=BS23001&week=${LAST_MONDAY}`,
    });
  });

  it('does not tell anyone about a smaller drop', async () => {
    const { service, notices, xp } = setup();
    await xp('BS23001', BEFORE, 100);
    await xp('BS23001', LAST, 71); // 29% less
    const result = await service.runWeekly(MONDAY);
    expect(result).toMatchObject({ alerted: 0, notices: 0 });
    expect(notices.pmNotices).toHaveLength(0);
  });

  it('does not tell anyone when the week before had 0 XP', async () => {
    const { service, notices, xp } = setup();
    await xp('BS23001', LAST, 50); // nothing the week before: a rise, and nothing to fall from
    await service.runWeekly(MONDAY);
    expect(notices.pmNotices).toHaveLength(0);
  });

  it('does not tell anyone when XP grew or stayed the same', async () => {
    const { service, notices, xp } = setup();
    await xp('BS23001', BEFORE, 60);
    await xp('BS23001', LAST, 60);
    await xp('BS23002', BEFORE, 20);
    await xp('BS23002', LAST, 80);
    await service.runWeekly(MONDAY);
    expect(notices.pmNotices).toHaveLength(0);
  });

  it('counts only AWARDED XP of the right weeks: pending XP and the current week do not count', async () => {
    const { service, notices, ledger, xp } = setup();
    await xp('BS23001', BEFORE, 100);
    await ledger.createEvent({ workspaceId: WS, userId: 'BS23001', source: 'KUDOS', amount: 100, key: 'pending', evidence: 'e', occurredOn: parseDay(LAST), status: 'PENDING' });
    await xp('BS23001', '2026-12-21', 500); // this Monday: not part of last week
    await xp('BS23001', '2026-12-06', 500); // three weeks back: not part of the week before
    await service.runWeekly(MONDAY);
    expect(notices.pmNotices.map((n) => n.message)).toEqual([
      'Amina Rahman earned 0 XP last week, down from 100 XP the week before (100% less).',
      'Amina Rahman earned 0 XP last week, down from 100 XP the week before (100% less).',
    ]);
  });

  it('follows the alert percentage of the rules', async () => {
    const { service, rules, notices, xp } = setup();
    rules.values = { ...rules.values, engagementDropAlertPct: 50 };
    await xp('BS23001', BEFORE, 100);
    await xp('BS23001', LAST, 60); // 40% less: below 50
    await xp('BS23002', BEFORE, 100);
    await xp('BS23002', LAST, 50); // 50% less
    await service.runWeekly(MONDAY);
    expect([...new Set(notices.pmNotices.map((n) => n.title))]).toEqual(['Engagement drop: Rafi Khan']);
  });

  it('reports the same trainee and week once, however often the run happens', async () => {
    const { service, notices, xp } = setup();
    await xp('BS23001', BEFORE, 100);
    await xp('BS23001', LAST, 10);
    const first = await service.runWeekly(MONDAY);
    const second = await service.runWeekly(MONDAY);
    const later = await service.runWeekly(new Date('2026-12-20T20:00:00Z')); // the same Monday, later in the night
    expect(first.notices).toBe(2);
    expect(second).toMatchObject({ alerted: 0, notices: 0 });
    expect(later).toMatchObject({ alerted: 0, notices: 0 });
    expect(notices.pmNotices).toHaveLength(2);
  });

  it('tells a PM who was not told yet and leaves the PM who was', async () => {
    const { service, notices, saved, xp } = setup();
    await xp('BS23001', BEFORE, 100);
    await xp('BS23001', LAST, 10);
    saved.push({ workspaceId: WS, category: 'Engagement drop', link: `/pm/gamification?tab=trainees&trainee=BS23001&week=${LAST_MONDAY}`, pmId: 'PM001' });
    await service.runWeekly(MONDAY);
    expect(notices.pmNotices.map((n) => n.pmId)).toEqual(['PM002']);
  });

  it('reports the same trainee again the next Monday when XP fell again', async () => {
    const { service, notices, xp } = setup({ pms: ['PM001'] });
    await xp('BS23001', BEFORE, 100);
    await xp('BS23001', LAST, 10); // week of Dec 14: 10 XP, down from 100
    await service.runWeekly(MONDAY);
    await service.runWeekly(new Date('2026-12-27T18:10:00Z')); // Monday Dec 28: the week of Dec 21 had 0 XP, down from 10
    expect(notices.pmNotices.map((n) => n.link)).toEqual([
      '/pm/gamification?tab=trainees&trainee=BS23001&week=2026-12-14',
      '/pm/gamification?tab=trainees&trainee=BS23001&week=2026-12-21',
    ]);
  });

  it('does nothing on any other day than Monday', async () => {
    const { service, notices, xp } = setup();
    await xp('BS23001', BEFORE, 100);
    await xp('BS23001', LAST, 10);
    expect(await service.runWeekly(TUESDAY)).toEqual({ checked: 0, alerted: 0, notices: 0, failed: 0 });
    expect(notices.pmNotices).toHaveLength(0);
  });

  it('skips archived trainees', async () => {
    const { service, notices, xp } = setup({ users: [{ userId: 'BS23001', name: 'Amina Rahman', archivedAt: new Date() }] });
    await xp('BS23001', BEFORE, 100);
    await xp('BS23001', LAST, 10);
    await service.runWeekly(MONDAY);
    expect(notices.pmNotices).toHaveLength(0);
  });

  it('sends nothing when the workspace has no PM', async () => {
    const { service, notices, xp } = setup({ pms: [] });
    await xp('BS23001', BEFORE, 100);
    await xp('BS23001', LAST, 10);
    expect(await service.runWeekly(MONDAY)).toMatchObject({ alerted: 0, notices: 0 });
    expect(notices.pmNotices).toHaveLength(0);
  });

  it('counts a failed notice and goes on with the next trainee', async () => {
    const { service, notices, xp } = setup();
    await xp('BS23001', BEFORE, 100);
    await xp('BS23001', LAST, 10);
    await xp('BS23002', BEFORE, 100);
    await xp('BS23002', LAST, 10);
    notices.failNext(new Error('bell is down'));
    const result = await service.runWeekly(MONDAY);
    expect(result).toMatchObject({ failed: 1, alerted: 1, notices: 2 });
    expect([...new Set(notices.pmNotices.map((n) => n.title))]).toEqual(['Engagement drop: Rafi Khan']);
  });
});
