/**
 * Who may manage assessments, Progress Checks and reports against a REAL PostgreSQL database.
 *
 * Rule: every PM can view AND manage the assessments, Progress Checks and reports of every user of THEIR OWN workspace
 * (not only the users they created); a PM of another workspace can see and change nothing there. The unit tests use a
 * mocked Prisma, so this file proves the workspace filter in the real SQL.
 *
 * "About you submitted" and "Progress Check submitted" go to EVERY PM of the workspace (one row each). The `Pm` table has
 * no active/inactive marker, so there is no "inactive PM" case to test.
 *
 * NOT RUN BY DEFAULT. Same rules as identity.e2e-spec.ts: point it at a throw-away TEST database.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * It writes rows only inside its own two workspaces and removes them at the end.
 */

import { randomBytes } from 'node:crypto';

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AiTaskHandlerRegistry } from '../../src/modules/ai-tasks/ai-task-handler.registry.js';
import { AiTaskService } from '../../src/modules/ai-tasks/ai-task.service.js';
import { AssessmentService } from '../../src/modules/assessment/assessment.service.js';
import { FinalAssessmentService } from '../../src/modules/ai-assessment/final-assessment.service.js';
import { NotificationsService } from '../../src/modules/notifications/notifications.service.js';
import { ReportsRepository } from '../../src/modules/reports/reports.repository.js';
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

suite('assessment: any PM manages every user of the workspace (real PostgreSQL)', () => {
  const run = randomBytes(3).toString('hex');
  const rnd = () => Math.floor(100000 + Math.random() * 899999);
  const pmA = `PM9${rnd()}`; // created the users
  const pmB = `PM9${rnd()}`; // a second PM of the SAME workspace
  const pmOther = `PM9${rnd()}`; // a PM of ANOTHER workspace
  const base = rnd();
  const userId = `BS239${base}1`;
  const otherUserId = `BS239${base}2`;

  let prisma: PrismaService;
  let assessment: AssessmentService;
  let finalAssessment: FinalAssessmentService;
  let reports: ReportsRepository;
  let workspaceId: string;
  let otherWorkspaceId: string;

  const actor = (sub: string, ws: string, role: 'PM' | 'USER' = 'PM') => ({ sub, sid: `sid-${sub}`, workspaceId: ws, role });
  const fa = (a: { sub: string; workspaceId: string }) => ({ pmId: a.sub, workspaceId: a.workspaceId });
  const pmBActor = () => actor(pmB, workspaceId);
  const otherActor = () => actor(pmOther, otherWorkspaceId);

  const newPm = (id: string, ws: string, tag: string) =>
    prisma.pm.create({ data: { pmId: id, workspaceId: ws, name: `PM ${tag}`, email: `e2e-assess-${tag}-${run}@example.test`, emailVerified: true } });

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
        onboardDate: new Date('2026-01-01T00:00:00Z'),
        departureDate: new Date('2099-01-01T00:00:00Z'),
      },
    });

  const intakeBody = {
    q1: 'Complete beginner',
    q2: ['Design'],
    q3: ['QA'],
    q4: ['I have not learned any of these yet'],
    q8: ['No projects yet'],
    q10: 'Not sure yet',
  };

  const progressCheckInput = (uid: string) => ({
    userId: uid,
    period: 'WEEKLY' as const,
    periodStart: '2026-11-28',
    periodEnd: '2026-12-04',
    assessmentDate: '2026-12-04',
    setup: {
      candidate: { fullName: 'E2E', employeeId: uid, totalExperience: 'In training' },
      topics: ['Git'],
      depth: 'INTERMEDIATE' as const,
      durationMin: 30,
      topicExperience: 'tasks',
      types: ['AUTO' as const],
    },
    questions: [
      { id: 1, type: 'MCQ' as const, topic: 'Git', text: 'Rebase?', options: ['a', 'b', 'c', 'd'], correctOption: 2, expectedPoints: [] },
    ],
  });

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    const notifications = new NotificationsService();
    const aiTasks = new AiTaskService(prisma, new AiTaskHandlerRegistry(), notifications);
    assessment = new AssessmentService(prisma, notifications, aiTasks);
    finalAssessment = new FinalAssessmentService(prisma, notifications, aiTasks, { recordFinalAssessment: async () => ({ created: false, eventId: null }) } as never);
    reports = new ReportsRepository(prisma);

    workspaceId = (await prisma.workspace.create({ data: { name: `e2e assess ${run}`, slug: `e2e-assess-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: `e2e assess other ${run}`, slug: `e2e-assess-other-${run}` } })).id;

    await newPm(pmA, workspaceId, 'a');
    await newPm(pmB, workspaceId, 'b');
    await newPm(pmOther, otherWorkspaceId, 'other');
    await newUser(userId, workspaceId, pmA); // created by PM A: PM B must be able to manage it
    await newUser(otherUserId, otherWorkspaceId, pmOther);
  }, 60_000);

  afterAll(async () => {
    for (const ws of [workspaceId, otherWorkspaceId].filter(Boolean)) {
      await prisma.aiTaskEvent.deleteMany({ where: { workspaceId: ws } });
      await prisma.aiTask.deleteMany({ where: { workspaceId: ws } });
      await prisma.notification.deleteMany({ where: { workspaceId: ws } });
      await prisma.report.deleteMany({ where: { workspaceId: ws } });
      await prisma.finalAssessment.deleteMany({ where: { workspaceId: ws } });
      await prisma.expertiseVersion.deleteMany({ where: { workspaceId: ws } });
      await prisma.retakeRequest.deleteMany({ where: { workspaceId: ws } });
      await prisma.user.deleteMany({ where: { workspaceId: ws } });
      await prisma.pm.deleteMany({ where: { workspaceId: ws } });
      await prisma.workspace.delete({ where: { id: ws } });
    }
    await prisma.$disconnect();
  });

  it('"About you" submitted: every PM of the workspace gets its own notification, a PM of another workspace gets none', async () => {
    const submitted = await assessment.submitIntake(actor(userId, workspaceId, 'USER'), intakeBody);
    const rows = await prisma.notification.findMany({ where: { workspaceId, title: 'About you submitted' }, select: { pmId: true, userId: true, link: true } });
    expect(rows.map((r) => r.pmId).toSorted((a, b) => String(a).localeCompare(String(b)))).toEqual([pmA, pmB].toSorted((a, b) => String(a).localeCompare(String(b))));
    expect(rows.every((r) => r.userId === null && r.link === `/pm/assessment/intakes/${submitted.id}`)).toBe(true);
    expect(await prisma.notification.count({ where: { workspaceId: otherWorkspaceId } })).toBe(0);
    expect(await prisma.notification.count({ where: { pmId: pmOther } })).toBe(0);
  });

  it('configureIntake rejects 0, negative, fractional, NaN, text and over-database minutes and changes nothing', async () => {
    const intake = await prisma.expertiseVersion.findFirstOrThrow({ where: { userId }, select: { id: true } });
    const tasksBefore = await prisma.aiTask.count({ where: { workspaceId } });
    for (const bad of [0, -1, 1.5, Number.NaN, 'abc', 2147483648]) {
      await expect(assessment.configureIntake(pmBActor(), intake.id, { durationMin: bad as number, totalMarks: 50 })).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(await prisma.aiTask.count({ where: { workspaceId } })).toBe(tasksBefore);
    expect(await prisma.expertiseVersion.findUniqueOrThrow({ where: { id: intake.id }, select: { status: true, durationMin: true } })).toEqual({ status: 'PENDING_CONFIGURATION', durationMin: null });
  });

  it('PM B configures the intake of a user created by PM A; a PM of another workspace gets 404 and nothing changes', async () => {
    const intake = await prisma.expertiseVersion.findFirstOrThrow({ where: { userId }, select: { id: true } });

    await expect(assessment.configureIntake(otherActor(), intake.id, { durationMin: 45, totalMarks: 50 })).rejects.toBeInstanceOf(NotFoundException);
    expect(await prisma.expertiseVersion.findUniqueOrThrow({ where: { id: intake.id }, select: { status: true, durationMin: true } })).toEqual({ status: 'PENDING_CONFIGURATION', durationMin: null });
    expect(await prisma.aiTask.count({ where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } } })).toBe(0);

    await assessment.configureIntake(pmBActor(), intake.id, { durationMin: 2147483647, totalMarks: 50 });
    expect(await prisma.expertiseVersion.findUniqueOrThrow({ where: { id: intake.id }, select: { status: true, durationMin: true, totalMarks: true } })).toEqual({ status: 'READY_TO_START', durationMin: 2147483647, totalMarks: 50 });
    const tasks = await prisma.aiTask.findMany({ where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } }, select: { workspaceId: true, kind: true, targetId: true, status: true } });
    expect(tasks).toEqual([{ workspaceId, kind: 'QUESTION_SET', targetId: intake.id, status: 'QUEUED' }]);
  });

  it('PM B approves a retake of a user created by PM A; a PM of another workspace gets 404 and nothing changes', async () => {
    await prisma.expertiseVersion.updateMany({ where: { userId }, data: { status: 'SUBMITTED', submittedAt: new Date(), marksObtained: 10 } });
    const request = await prisma.retakeRequest.create({ data: { workspaceId, userId } });

    await expect(assessment.decideRetake(otherActor(), request.id, { approve: true })).rejects.toBeInstanceOf(NotFoundException);
    expect(await prisma.retakeRequest.findUniqueOrThrow({ where: { id: request.id }, select: { status: true, decidedById: true } })).toEqual({ status: 'PENDING', decidedById: null });
    expect(await prisma.expertiseVersion.count({ where: { userId } })).toBe(1);

    await assessment.decideRetake(pmBActor(), request.id, { approve: true });
    expect(await prisma.retakeRequest.findUniqueOrThrow({ where: { id: request.id }, select: { status: true, decidedById: true } })).toEqual({ status: 'USED', decidedById: pmB });
    expect(await prisma.expertiseVersion.count({ where: { userId } })).toBe(2);
  });

  it('PM B assigns and closes a Progress Check for a user created by PM A; every PM of the workspace is told it was handed in', async () => {
    await expect(finalAssessment.assign(fa(otherActor()), progressCheckInput(userId))).rejects.toBeInstanceOf(NotFoundException);
    expect(await prisma.finalAssessment.count({ where: { userId } })).toBe(0);

    const item = await finalAssessment.assign(fa(pmBActor()), progressCheckInput(userId));
    expect(item.userId).toBe(userId);
    expect((await finalAssessment.list(fa(pmBActor()))).map((r) => r.id)).toContain(item.id);
    expect(await finalAssessment.list(fa(otherActor()))).toEqual([]);

    // The user started it long ago and never handed in: the time is over.
    await prisma.finalAssessment.update({ where: { id: item.id }, data: { status: 'IN_PROGRESS', startedAt: new Date(Date.now() - 3 * 60 * 60 * 1000) } });

    await expect(finalAssessment.close(fa(otherActor()), item.id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await prisma.finalAssessment.findUniqueOrThrow({ where: { id: item.id }, select: { status: true } })).status).toBe('IN_PROGRESS');

    await finalAssessment.close(fa(pmBActor()), item.id);
    expect((await prisma.finalAssessment.findUniqueOrThrow({ where: { id: item.id }, select: { status: true } })).status).toBe('SUBMITTED');
    const rows = await prisma.notification.findMany({ where: { workspaceId, category: 'Progress Check submitted' }, select: { pmId: true } });
    expect(rows.map((r) => r.pmId).toSorted((a, b) => String(a).localeCompare(String(b)))).toEqual([pmA, pmB].toSorted((a, b) => String(a).localeCompare(String(b))));
    expect(await prisma.notification.count({ where: { pmId: pmOther } })).toBe(0);
  });

  it('PM B reads the report data of a user created by PM A; a PM of another workspace cannot', async () => {
    expect((await reports.findScopedUser(workspaceId, userId))?.userId).toBe(userId);
    expect(await reports.findScopedUser(otherWorkspaceId, userId)).toBeNull();
    expect(await reports.findScopedUser(workspaceId, otherUserId)).toBeNull();

    const report = await prisma.report.create({
      data: { workspaceId, userId, periodType: 'MONTHLY', periodStart: new Date('2026-11-01T00:00:00Z'), periodEnd: new Date('2026-11-30T00:00:00Z'), sections: {} },
    });
    expect((await reports.findScopedReportById(workspaceId, report.id))?.id).toBe(report.id);
    expect(await reports.findScopedReportById(otherWorkspaceId, report.id)).toBeNull();
    await prisma.report.delete({ where: { id: report.id } });
  });
});
