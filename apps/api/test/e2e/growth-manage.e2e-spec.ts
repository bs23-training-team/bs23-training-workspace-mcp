/**
 * Who may manage growth and engagement work against a REAL PostgreSQL database.
 *
 * Rule: every PM can view AND manage the XP, streak freezes, badges, quests, kudos and leaderboard of every user of THEIR OWN
 * workspace (not only the users they created); a PM of another workspace can see and change nothing there. The unit tests use
 * mocked ports, so this file proves the workspace filter in the real SQL.
 *
 * The "suspicious kudos" alert goes to EVERY PM of the workspace, one notification per PM, and to no PM of another workspace.
 * The `Pm` table has no active/inactive marker, so there is no "inactive PM" case.
 *
 * NOT RUN BY DEFAULT. Same rules as identity.e2e-spec.ts: point it at a throw-away TEST database.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * It writes rows only inside its own two workspaces and removes them at the end.
 */

import { randomBytes, randomUUID } from 'node:crypto';

import { ConfigService } from '@nestjs/config';

import { BadgesService } from '../../src/modules/growth-core/badges/badges.service.js';
import { StreakService } from '../../src/modules/growth-core/streak/streak.service.js';
import { NO_STREAK_MILESTONES } from '../support/modules/growth-core/testing/no-streak-milestones.js';
import { FakeCalendarSource } from '../support/modules/growth-core/testing/fake-calendar-source.js';
import { FakeKudosPort } from '../support/modules/growth-core/testing/fake-kudos-port.js';
import { FakeNotificationPort } from '../support/modules/growth-core/testing/fake-notification-port.js';
import { FakeSprintSource } from '../support/modules/growth-core/testing/fake-sprint-source.js';
import { LevelsService } from '../../src/modules/growth-core/levels/levels.service.js';
import { parseDay } from '../../src/modules/growth-core/time/org-time.js';
import { XpAdjustmentService } from '../../src/modules/growth-core/xp/xp-adjustment.service.js';
import { manualKey } from '../../src/modules/growth-core/xp/xp-keys.js';
import { XpLedgerService } from '../../src/modules/growth-core/xp/xp-ledger.service.js';
import { XpReviewService } from '../../src/modules/growth-core/xp/xp-review.service.js';
import { XpRulesService } from '../../src/modules/growth-core/index.js';
import { KudosService } from '../../src/modules/engagement/kudos/kudos.service.js';
import { LeaderboardService } from '../../src/modules/engagement/leaderboard/leaderboard.service.js';
import { QuestsService } from '../../src/modules/engagement/quests/quests.service.js';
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

suite('growth and engagement: any PM manages every user of the workspace (real PostgreSQL)', () => {
  const run = randomBytes(3).toString('hex');
  const rnd = () => Math.floor(100000 + Math.random() * 899999);
  const pmA = `PM8${rnd()}`; // created the users
  const pmB = `PM8${rnd()}`; // a second PM of the SAME workspace
  const pmOther = `PM8${rnd()}`; // a PM of ANOTHER workspace
  const base = rnd();
  const userId = `BS238${base}1`; // created by pmA
  const peerId = `BS238${base}2`; // created by pmB
  const otherUserId = `BS238${base}3`; // in the other workspace
  const fixedNow = new Date('2026-11-19T06:00:00Z');
  const clock = { now: () => fixedNow };

  let prisma: PrismaService;
  let notices: FakeNotificationPort;
  let ledger: XpLedgerService;
  let adjust: XpAdjustmentService;
  let review: XpReviewService;
  let streaks: StreakService;
  let badges: BadgesService;
  let quests: QuestsService;
  let board: LeaderboardService;
  let kudos: KudosService;
  let workspaceId: string;
  let otherWorkspaceId: string;

  const byId = (a: string, b: string) => a.localeCompare(b);

  const newPm = (id: string, ws: string, tag: string) =>
    prisma.pm.create({ data: { pmId: id, workspaceId: ws, name: `PM ${tag}`, email: `e2e-growth-${tag}-${run}@example.test`, emailVerified: true } });

  const newUser = (id: string, ws: string, createdBy: string) =>
    prisma.user.create({
      data: {
        userId: id,
        workspaceId: ws,
        name: `User ${id}`,
        email: `${id.toLowerCase()}-${run}@example.test`,
        emailVerified: true,
        resource: 'TRAINEE',
        pmId: createdBy,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-11-01T00:00:00Z'),
        departureDate: new Date('2099-01-01T00:00:00Z'),
      },
    });

  const pendingEvent = (uid: string, ws: string) =>
    ledger.createEvent({
      workspaceId: ws,
      userId: uid,
      source: 'MANUAL_ADJUSTMENT',
      amount: 10,
      key: manualKey(randomUUID()),
      evidence: 'e2e pending',
      occurredOn: parseDay('2026-11-18'),
      status: 'PENDING',
    });

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    notices = new FakeNotificationPort();
    ledger = new XpLedgerService(prisma);
    const levels = new LevelsService(prisma, notices);
    adjust = new XpAdjustmentService(prisma, ledger, clock);
    review = new XpReviewService(prisma, notices, ledger, levels, new XpRulesService(prisma));
    streaks = new StreakService(prisma, new FakeSprintSource(), new FakeCalendarSource(), clock, NO_STREAK_MILESTONES);
    badges = new BadgesService(prisma, notices, streaks, new FakeKudosPort(), clock);
    quests = new QuestsService(prisma, ledger, levels, clock);
    board = new LeaderboardService(prisma, ledger, levels, clock);
    kudos = new KudosService(prisma, ledger, new XpRulesService(prisma), new NotificationsService(), clock);

    workspaceId = (await prisma.workspace.create({ data: { name: `e2e growth ${run}`, slug: `e2e-growth-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: `e2e growth other ${run}`, slug: `e2e-growth-other-${run}` } })).id;
    await prisma.xpRule.create({ data: { workspaceId } });
    await prisma.xpRule.create({ data: { workspaceId: otherWorkspaceId } });
    await newPm(pmA, workspaceId, 'a');
    await newPm(pmB, workspaceId, 'b');
    await newPm(pmOther, otherWorkspaceId, 'o');
    await newUser(userId, workspaceId, pmA);
    await newUser(peerId, workspaceId, pmB);
    await newUser(otherUserId, otherWorkspaceId, pmOther);
  });

  afterAll(async () => {
    for (const ws of [workspaceId, otherWorkspaceId].filter(Boolean)) {
      await prisma.notification.deleteMany({ where: { workspaceId: ws } });
      await prisma.badgeAward.deleteMany({ where: { workspaceId: ws } });
      await prisma.badge.deleteMany({ where: { workspaceId: ws } });
      await prisma.questProgress.deleteMany({ where: { workspaceId: ws } });
      await prisma.streakFreeze.deleteMany({ where: { workspaceId: ws } });
      await prisma.streak.deleteMany({ where: { workspaceId: ws } });
      await prisma.xpReview.deleteMany({ where: { workspaceId: ws } });
      await prisma.xpEvent.deleteMany({ where: { workspaceId: ws } });
      await prisma.quest.deleteMany({ where: { workspaceId: ws } });
      await prisma.kudos.deleteMany({ where: { workspaceId: ws } });
      await prisma.leaderboardPreference.deleteMany({ where: { workspaceId: ws } });
      await prisma.level.deleteMany({ where: { workspaceId: ws } });
      await prisma.xpRule.deleteMany({ where: { workspaceId: ws } });
      await prisma.user.deleteMany({ where: { workspaceId: ws } });
      await prisma.pm.deleteMany({ where: { workspaceId: ws } });
      await prisma.workspace.delete({ where: { id: ws } });
    }
    await prisma.$disconnect();
  });

  it('PM B adjusts XP of a user PM A created; a PM of another workspace finds nobody and nothing changes', async () => {
    await expect(adjust.adjust({ workspaceId: otherWorkspaceId, userId, pmId: pmOther, amount: 5, reason: 'Not mine' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await prisma.xpEvent.count({ where: { userId } })).toBe(0);

    const result = await adjust.adjust({ workspaceId, userId, pmId: pmB, amount: 5, reason: 'Helped the team' });
    expect(result.newTotal).toBe(5);
    expect((await prisma.xpEvent.findFirstOrThrow({ where: { userId } })).evidence).toContain(pmB);
  });

  it('PM B reviews an XP event of a user PM A created; a PM of another workspace gets NOT_FOUND and the event stays pending', async () => {
    const eventId = (await pendingEvent(userId, workspaceId)).event.id;

    await expect(
      review.decide({ workspaceId: otherWorkspaceId, eventId, pmId: pmOther, toStatus: 'AWARDED', reason: 'Not mine' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await prisma.xpEvent.findUniqueOrThrow({ where: { id: eventId } })).status).toBe('PENDING');

    const decided = await review.decide({ workspaceId, eventId, pmId: pmB, toStatus: 'AWARDED', reason: 'Checked' });
    expect(decided.toStatus).toBe('AWARDED');
  });

  it('PM B grants a streak freeze to a user PM A created; a PM of another workspace gets NOT_FOUND and nothing is written', async () => {
    const input = { userId, date: '2026-11-17' as never, source: 'LEAVE' as const, reason: 'Approved leave' };
    await expect(streaks.grantFreeze({ workspaceId: otherWorkspaceId, pmId: pmOther, ...input })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await prisma.streakFreeze.count({ where: { userId } })).toBe(0);

    await streaks.grantFreeze({ workspaceId, pmId: pmB, ...input });
    expect(await prisma.streakFreeze.count({ where: { userId } })).toBe(1);
    expect((await prisma.streakFreeze.findMany({ where: { userId } })).map((f) => f.grantedById)).toEqual([pmB]);
  });

  it('PM B awards and revokes a Special badge for a user PM A created; a PM of another workspace gets NOT_FOUND and nothing changes', async () => {
    const { badgeId } = await badges.create({ workspaceId, pmId: pmA, name: `Helper ${run}`, icon: '🏅', kind: 'SPECIAL', criteria: 'Helped' });

    await expect(
      badges.awardSpecial({ workspaceId: otherWorkspaceId, badgeId, userId, pmId: pmOther, evidence: 'Not mine' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await prisma.badgeAward.count({ where: { badgeId } })).toBe(0);

    const { awardId } = await badges.awardSpecial({ workspaceId, badgeId, userId, pmId: pmB, evidence: 'Led the demo' });
    await expect(badges.revoke({ workspaceId: otherWorkspaceId, awardId, pmId: pmOther, reason: 'Not mine' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await prisma.badgeAward.findUniqueOrThrow({ where: { id: awardId } })).revokedAt).toBeNull();

    await badges.revoke({ workspaceId, awardId, pmId: pmB, reason: 'Awarded by mistake' });
    expect((await prisma.badgeAward.findUniqueOrThrow({ where: { id: awardId } })).revokedById).toBe(pmB);
  });

  it('PM B verifies a quest for a user PM A created; a PM of another workspace gets NOT_FOUND and nothing is paid', async () => {
    const { questId } = await quests.create({
      workspaceId,
      pmId: pmA,
      name: `Quest ${run}`,
      description: 'e2e',
      target: 2,
      reward: 15,
      startDate: '2026-11-16',
      endDate: '2026-11-22',
    });
    await quests.setProgress({ workspaceId, questId, userId, pmId: pmA, count: 2 });

    await expect(quests.verify({ workspaceId: otherWorkspaceId, questId, userId, pmId: pmOther })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await prisma.xpEvent.count({ where: { userId, source: 'QUEST' } })).toBe(0);

    const result = await quests.verify({ workspaceId, questId, userId, pmId: pmB });
    expect(result).toMatchObject({ paid: true, amount: 15 });
    expect((await quests.progressForPm(workspaceId, questId)).map((p) => p.managedByYou)).toEqual([true]);
    expect(await quests.progressForPm(otherWorkspaceId, questId)).toEqual([]);
  });

  it('the leaderboard is one board for the workspace: users of both PMs together, nobody from another workspace', async () => {
    await adjust.adjust({ workspaceId, userId: peerId, pmId: pmA, amount: 500, reason: 'Board check' });
    await adjust.adjust({ workspaceId: otherWorkspaceId, userId: otherUserId, pmId: pmOther, amount: 900, reason: 'Other board' });

    const page = await board.get({ workspaceId, viewer: { role: 'USER', userId }, window: 'all' });
    const ids = (page.rows as unknown as { userId?: string; name: string }[]).map((r) => r.name);
    expect(ids).toContain(`User ${peerId}`);
    expect(ids).toContain('You');
    expect(JSON.stringify(page)).not.toContain(otherUserId);

    const asPm = await board.get({ workspaceId, viewer: { role: 'PM' }, window: 'all' });
    expect((asPm.rows as unknown as { userId: string }[]).map((r) => r.userId).sort(byId)).toEqual([userId, peerId].sort(byId));

    // a viewer of this workspace does not exist in the other one
    await expect(board.get({ workspaceId: otherWorkspaceId, viewer: { role: 'USER', userId }, window: 'all' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('a mutual kudos exchange notifies every PM of the workspace exactly once and no PM of another workspace', async () => {
    const send = (from: string, to: string) =>
      kudos.send({ workspaceId, fromUserId: from, toUserId: to, category: 'HELPFUL', message: 'Thanks for the help' });
    await send(userId, peerId);
    await send(peerId, userId);

    const alerts = await prisma.notification.findMany({ where: { category: 'Suspicious kudos', workspaceId } });
    expect(alerts.map((n) => n.pmId ?? '').sort(byId)).toEqual([pmA, pmB].sort(byId));
    expect(await prisma.notification.count({ where: { workspaceId: otherWorkspaceId } })).toBe(0);
    expect(await prisma.notification.count({ where: { pmId: pmOther } })).toBe(0);
  });
});
