/**
 * Who may manage sprint, attendance and learning work against a REAL PostgreSQL database.
 *
 * Rule: every PM can view AND manage the sprint tasks, team reports, DS sheets, leave, manual attendance and learning
 * submissions of every user and team of THEIR OWN workspace (not only the ones they created); a PM of another workspace
 * can see and change nothing there. The unit tests use a mocked Prisma, so this file proves the workspace filter in the real SQL.
 *
 * The "waiting for its owner" escalation goes to EVERY PM of the workspace, one outbox event per PM, and to no PM of another
 * workspace. The `Pm` table has no active/inactive marker, so there is no "inactive PM" case.
 *
 * The learning assignment store is in memory (no table), so the grading rule is covered by assignment.service.spec.ts; here the
 * real `User` lookup it uses (`PrismaUserDirectory`) is proved against PostgreSQL.
 *
 * NOT RUN BY DEFAULT. Same rules as identity.e2e-spec.ts: point it at a throw-away TEST database.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * It writes rows only inside its own two workspaces and removes them at the end.
 */

import { randomBytes } from 'node:crypto';

import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaUserDirectory } from '../src/modules/learning/assignment/user-directory.port.js';
import { LeaveService } from '../src/modules/attendance/leave/leave.service.js';
import { ManualAttendanceService } from '../src/modules/attendance/manual/manual-attendance.service.js';
import { PmReportsService } from '../src/modules/sprint/pm-reports.service.js';
import { PmSheetService } from '../src/modules/sprint/pm-sheet.service.js';
import { PmSprintService } from '../src/modules/sprint/pm-sprint.service.js';
import { OutboxNotification } from '../src/modules/sprint/ports/local-ports.js';
import { SprintRepository } from '../src/modules/sprint/sprint.repository.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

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

suite('sprint, attendance, learning: any PM manages every user and team of the workspace (real PostgreSQL)', () => {
  const run = randomBytes(3).toString('hex');
  const rnd = () => Math.floor(100000 + Math.random() * 899999);
  const pmA = `PM9${rnd()}`; // created the users and the team
  const pmB = `PM9${rnd()}`; // a second PM of the SAME workspace
  const pmOther = `PM9${rnd()}`; // a PM of ANOTHER workspace
  const base = rnd();
  const userId = `BS239${base}1`;
  const otherUserId = `BS239${base}2`;
  const now = new Date('2026-12-10T05:00:00Z');
  const growth = { afterStreakChange: vi.fn(async () => undefined) };

  let prisma: PrismaService;
  let sprint: PmSprintService;
  let reports: PmReportsService;
  let sheet: PmSheetService;
  let leave: LeaveService;
  let manual: ManualAttendanceService;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let teamId: string;
  let ownerId: string;

  const sprintActor = (pmId: string, ws: string) => ({ role: 'PM' as const, pmId, workspaceId: ws });
  const attendanceActor = (sub: string, ws: string) => ({ sub, workspaceId: ws, role: 'PM' as const });
  const byId = (a: string, b: string) => a.localeCompare(b);

  const newPm = (id: string, ws: string, tag: string) =>
    prisma.pm.create({ data: { pmId: id, workspaceId: ws, name: `PM ${tag}`, email: `e2e-sprint-${tag}-${run}@example.test`, emailVerified: true } });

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

  const newTask = (uid: string, ws: string, over: Record<string, unknown> = {}) =>
    prisma.sprintTask.create({
      data: {
        workspaceId: ws,
        userId: uid,
        date: new Date('2026-12-09T00:00:00Z'),
        title: `Task ${run}`,
        description: 'e2e',
        category: 'LND',
        plannedHours: 2,
        ownerId,
        verification: 'PENDING',
        ownerRequestedAt: new Date('2026-12-09T03:00:00Z'),
        ...over,
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    const repository = new SprintRepository(prisma);
    const clock = { now: () => now };
    sprint = new PmSprintService(repository, clock, new OutboxNotification());
    reports = new PmReportsService(repository);
    sheet = new PmSheetService(repository, clock);
    leave = new LeaveService(prisma, growth as never);
    manual = new ManualAttendanceService(prisma);

    workspaceId = (await prisma.workspace.create({ data: { name: `e2e sprint ${run}`, slug: `e2e-sprint-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: `e2e sprint other ${run}`, slug: `e2e-sprint-other-${run}` } })).id;

    await newPm(pmA, workspaceId, 'a');
    await newPm(pmB, workspaceId, 'b');
    await newPm(pmOther, otherWorkspaceId, 'other');
    await newUser(userId, workspaceId, pmA); // created by PM A: PM B must be able to manage everything of it
    await newUser(otherUserId, otherWorkspaceId, pmOther);

    teamId = (await prisma.team.create({ data: { workspaceId, name: `Team A ${run}`, pmId: pmA } })).id;
    await prisma.membership.create({ data: { workspaceId, teamId, userId } });
    ownerId = (await prisma.taskOwner.create({ data: { workspaceId, name: 'L&D', kind: 'LND', email: `lnd-${run}@example.test` } })).id;
  }, 60_000);

  afterAll(async () => {
    for (const ws of [workspaceId, otherWorkspaceId].filter(Boolean)) {
      await prisma.outboxEvent.deleteMany({ where: { workspaceId: ws } });
      await prisma.dsSheetCell.deleteMany({ where: { workspaceId: ws } });
      await prisma.sprintWeek.deleteMany({ where: { workspaceId: ws } });
      await prisma.sprintTask.deleteMany({ where: { workspaceId: ws } });
      await prisma.taskOwner.deleteMany({ where: { workspaceId: ws } });
      await prisma.leaveDecision.deleteMany({ where: { workspaceId: ws } });
      await prisma.leaveRequest.deleteMany({ where: { workspaceId: ws } });
      await prisma.attendance.deleteMany({ where: { workspaceId: ws } });
      await prisma.membership.deleteMany({ where: { workspaceId: ws } });
      await prisma.team.deleteMany({ where: { workspaceId: ws } });
      await prisma.user.deleteMany({ where: { workspaceId: ws } });
      await prisma.pm.deleteMany({ where: { workspaceId: ws } });
      await prisma.workspace.delete({ where: { id: ws } });
    }
    await prisma.$disconnect();
  });

  it('PM B records the owner reply for a task of a user PM A created; a PM of another workspace gets NOT_FOUND and nothing changes', async () => {
    const task = await newTask(userId, workspaceId);

    await expect(sprint.recordOwnerReply(sprintActor(pmOther, otherWorkspaceId), task.id, 'VERIFIED')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await prisma.sprintTask.findUniqueOrThrow({ where: { id: task.id }, select: { verification: true, ownerReplyById: true } })).toEqual({ verification: 'PENDING', ownerReplyById: null });

    const view = await sprint.recordOwnerReply(sprintActor(pmB, workspaceId), task.id, 'VERIFIED');
    expect(view.verification).toBe('VERIFIED');
    expect(await prisma.sprintTask.findUniqueOrThrow({ where: { id: task.id }, select: { verification: true, ownerReplyById: true } })).toEqual({ verification: 'VERIFIED', ownerReplyById: pmB });
    // "The owner answered" goes to the PM who recorded the answer only.
    const events = await prisma.outboxEvent.findMany({ where: { workspaceId, type: 'notification.sprint' }, select: { payload: true } });
    const recipients = events.map((e) => (e.payload as { recipient: { pmId: string } }).recipient.pmId);
    expect(recipients).toEqual([pmB]);
  });

  it('PM B opens the team report and the DS sheet of PM A\'s team; a PM of another workspace gets 403 / 404', async () => {
    const reportQuery = { type: 'daily', date: '2026-12-09', teamId } as never;
    const report = await reports.getReports(sprintActor(pmB, workspaceId), reportQuery);
    expect(report.rows.map((r) => r.userId)).toEqual([userId]);
    await expect(reports.getReports(sprintActor(pmOther, otherWorkspaceId), reportQuery)).rejects.toMatchObject({ code: 'FORBIDDEN_SCOPE' });
    // The report without a team covers every active user of the workspace, and only of the workspace.
    const all = await reports.getReports(sprintActor(pmB, workspaceId), { type: 'daily', date: '2026-12-09' } as never);
    expect(all.rows.map((r) => r.userId)).toEqual([userId]);

    const week = await sheet.addSprintWeek(sprintActor(pmB, workspaceId), teamId, '2026-12-07');
    expect((await sheet.listWeeks(sprintActor(pmB, workspaceId), teamId)).map((w) => w.id)).toContain(week.id);
    const opened = await sheet.getSheet(sprintActor(pmB, workspaceId), week.id);
    expect(opened.rows.map((r) => r.userId)).toEqual([userId]);

    await expect(sheet.listWeeks(sprintActor(pmOther, otherWorkspaceId), teamId)).rejects.toMatchObject({ code: 'FORBIDDEN_SCOPE' });
    await expect(sheet.addSprintWeek(sprintActor(pmOther, otherWorkspaceId), teamId, '2026-12-14')).rejects.toMatchObject({ code: 'FORBIDDEN_SCOPE' });
    await expect(sheet.getSheet(sprintActor(pmOther, otherWorkspaceId), week.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await prisma.sprintWeek.count({ where: { teamId } })).toBe(1);
  });

  it('PM B approves a leave request of a user PM A created; a PM of another workspace gets 404 and nothing changes', async () => {
    const request = await prisma.leaveRequest.create({
      data: { workspaceId, userId, startDate: new Date('2026-12-20T00:00:00Z'), endDate: new Date('2026-12-21T00:00:00Z'), type: 'PERSONAL', reason: 'e2e' },
    });

    expect((await leave.listForPm(attendanceActor(pmB, workspaceId))).items.map((i) => i.id)).toContain(request.id);
    expect((await leave.listForPm(attendanceActor(pmOther, otherWorkspaceId))).items).toEqual([]);

    await expect(leave.decide(attendanceActor(pmOther, otherWorkspaceId), request.id, { approve: true, note: 'no' })).rejects.toMatchObject({ status: 404 });
    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: request.id }, select: { status: true } })).status).toBe('PENDING');
    expect(await prisma.leaveDecision.count({ where: { leaveRequestId: request.id } })).toBe(0);

    const decided = await leave.decide(attendanceActor(pmB, workspaceId), request.id, { approve: true, note: 'Enjoy' });
    expect(decided).toMatchObject({ status: 'APPROVED', reviewerId: pmB });
    expect(await prisma.leaveDecision.count({ where: { leaveRequestId: request.id, decidedById: pmB } })).toBe(1);
  });

  it('PM B records manual attendance for a user PM A created; a PM of another workspace gets 403 and nothing is written', async () => {
    const body = { traineeUserId: userId, date: '2026-12-09', entry: '09:30', exit: '17:30' };

    await expect(manual.create(attendanceActor(pmOther, otherWorkspaceId), body, now)).rejects.toBeInstanceOf(ForbiddenException);
    expect(await prisma.attendance.count({ where: { userId } })).toBe(0);

    const saved = await manual.create(attendanceActor(pmB, workspaceId), body, now);
    expect(saved).toMatchObject({ traineeUserId: userId, source: 'PM_ENTERED' });
    expect(await prisma.attendance.findFirstOrThrow({ where: { userId }, select: { enteredById: true, source: true } })).toEqual({ enteredById: pmB, source: 'PM_ENTERED' });
  });

  it('the "waiting for its owner" escalation reaches every PM of the workspace and no PM of another workspace', async () => {
    await prisma.outboxEvent.deleteMany({ where: { workspaceId } });
    const stale = await newTask(userId, workspaceId, { title: `Stale ${run}` });
    const staleOther = await newTask(otherUserId, otherWorkspaceId, { title: `Stale other ${run}`, ownerId: (await prisma.taskOwner.create({ data: { workspaceId: otherWorkspaceId, name: 'L&D other', kind: 'LND', email: `lnd-o-${run}@example.test` } })).id });

    await sprint.runNoReplyCheck(now);

    const mine = await prisma.outboxEvent.findMany({ where: { workspaceId, type: 'notification.sprint' }, select: { payload: true } });
    const recipients = mine.map((e) => (e.payload as { recipient: { pmId: string }; title: string }).recipient.pmId).toSorted(byId);
    expect(recipients).toEqual([pmA, pmB].toSorted(byId));
    expect(mine.every((e) => (e.payload as { title: string }).title === 'A task is waiting for its owner')).toBe(true);

    const theirs = await prisma.outboxEvent.findMany({ where: { workspaceId: otherWorkspaceId, type: 'notification.sprint' }, select: { payload: true } });
    expect(theirs.map((e) => (e.payload as { recipient: { pmId: string } }).recipient.pmId)).toEqual([pmOther]);

    // Told once: a second run adds nothing.
    await sprint.runNoReplyCheck(now);
    expect(await prisma.outboxEvent.count({ where: { workspaceId, type: 'notification.sprint' } })).toBe(2);
    expect((await prisma.sprintTask.findUniqueOrThrow({ where: { id: stale.id }, select: { pendingAlertSentAt: true } })).pendingAlertSentAt).not.toBeNull();
    expect((await prisma.sprintTask.findUniqueOrThrow({ where: { id: staleOther.id }, select: { pendingAlertSentAt: true } })).pendingAlertSentAt).not.toBeNull();
  });

  it('learning: the user lookup for grading finds a user PM A created for any PM of the workspace, and none from another workspace', async () => {
    const directory = new PrismaUserDirectory(prisma);
    expect(await directory.findUserInWorkspace(workspaceId, userId)).toEqual({ userId });
    expect(await directory.findUserInWorkspace(otherWorkspaceId, userId)).toBeNull();
    expect(await directory.findUserInWorkspace(workspaceId, otherUserId)).toBeNull();
  });
});
