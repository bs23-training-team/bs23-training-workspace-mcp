/**
 * "Retake decided" against a REAL PostgreSQL database (assessment-retake-decision.spec.ts covers the same rules with a mocked Prisma).
 *
 * A trainee asks for a retake: the request is NOT stored as a notice, the PM sees it computed under "Retake requests" and the trainee
 * sees "Retake request sent". A PM declines (or approves): the trainee gets ONE stored "Retake decided" notice, and the trainee's
 * list no longer also works out the same decision. A refused approval (previous assessment not graded) leaves no decision and no notice.
 *
 * NOT RUN BY DEFAULT. Same rules as directory-list.e2e-spec.ts: point it at a throw-away TEST database.
 * It writes rows only inside its own workspace and removes them at the end.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * The database name must contain "test" and E2E_CONFIRM_TEST_DB must be "yes". The migration must already be applied.
 */

import { randomBytes } from 'node:crypto';

import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AiTaskHandlerRegistry } from '../../src/modules/ai-tasks/ai-task-handler.registry.js';
import { AiTaskService } from '../../src/modules/ai-tasks/ai-task.service.js';
import { AssessmentService } from '../../src/modules/assessment/assessment.service.js';
import { NotificationBellService } from '../../src/modules/notifications/notification-bell.service.js';
import { NotificationPreferenceService } from '../../src/modules/notifications/notification-preference.service.js';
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

suite('retake decided notice (real PostgreSQL)', () => {
  const run = randomBytes(3).toString('hex');
  const rnd = () => Math.floor(100000 + Math.random() * 800000);
  const pmA = `PM9${rnd()}`;
  const pmB = `PM9${rnd()}`;
  const trainee = `BS239${rnd()}1`;
  const other = `BS239${rnd()}2`;

  let prisma: PrismaService;
  let notifications: NotificationsService;
  let assessment: AssessmentService;
  let bell: NotificationBellService;
  let workspaceId: string;

  const actor = (sub: string, role: 'PM' | 'USER') => ({ sub, sid: `sid-${sub}`, workspaceId, role });
  const asPm = (pmId: string) => actor(pmId, 'PM');
  const asTrainee = (userId = trainee) => actor(userId, 'USER');
  const storedFor = (userId: string) => prisma.notification.findMany({ where: { workspaceId, userId, category: 'Retake decided' }, orderBy: { createdAt: 'asc' } });
  const titlesOf = async (items: Promise<unknown[]>) => ((await items) as { title: string }[]).map((i) => i.title);

  const newUser = (id: string) =>
    prisma.user.create({
      data: {
        userId: id,
        workspaceId,
        name: `User ${id}`,
        email: `${id.toLowerCase()}-${run}@example.test`,
        emailVerified: true,
        resource: 'TRAINEE',
        pmId: pmA,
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

  /** The trainee's latest assessment is handed in and graded, so a retake can be asked for. */
  const gradeLatest = (userId: string) =>
    prisma.expertiseVersion.updateMany({ where: { userId, workspaceId }, data: { status: 'SUBMITTED', submittedAt: new Date(), marksObtained: 20 } });

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    notifications = new NotificationsService();
    const aiTasks = new AiTaskService(prisma, new AiTaskHandlerRegistry(), notifications);
    assessment = new AssessmentService(prisma, notifications, aiTasks);
    const preferences = new NotificationPreferenceService(prisma);
    bell = new NotificationBellService(prisma, preferences);

    workspaceId = (await prisma.workspace.create({ data: { name: `e2e retake ${run}`, slug: `e2e-retake-${run}` } })).id;
    for (const [id, tag] of [[pmA, 'a'], [pmB, 'b']] as const) {
      await prisma.pm.create({ data: { pmId: id, workspaceId, name: `PM ${tag}`, email: `e2e-retake-${tag}-${run}@example.test`, emailVerified: true } });
    }
    await newUser(trainee);
    await newUser(other);
    await assessment.submitIntake(asTrainee(), intakeBody);
    await assessment.submitIntake(asTrainee(other), intakeBody);
    await prisma.notification.deleteMany({ where: { workspaceId } }); // the "About you submitted" notices are not what this file looks at
  }, 60_000);

  afterAll(async () => {
    await prisma.aiTaskEvent.deleteMany({ where: { workspaceId } });
    await prisma.aiTask.deleteMany({ where: { workspaceId } });
    await prisma.notification.deleteMany({ where: { workspaceId } });
    await prisma.expertiseVersion.deleteMany({ where: { workspaceId } });
    await prisma.retakeRequest.deleteMany({ where: { workspaceId } });
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.pm.deleteMany({ where: { workspaceId } });
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  let requestId: string;

  it('a retake request is not stored as a notice: the PM sees it worked out, the trainee sees "Retake request sent"', async () => {
    const first = await prisma.expertiseVersion.findFirstOrThrow({ where: { userId: trainee }, select: { id: true } });
    await gradeLatest(trainee);
    const requested = await assessment.requestRetake(asTrainee(), first.id);
    requestId = requested.id;

    expect(await prisma.notification.count({ where: { workspaceId } })).toBe(0);
    expect(await titlesOf(assessment.inbox(asPm(pmA)) as Promise<unknown[]>)).toEqual(['Retake requested']);
    expect(await titlesOf(assessment.inbox(asPm(pmB)) as Promise<unknown[]>)).toEqual(['Retake requested']);
    expect(await titlesOf(assessment.inbox(asTrainee()) as Promise<unknown[]>)).toEqual(['Retake request sent']);
  });

  it('a trainee cannot decide it (403), and nothing is stored', async () => {
    await expect(assessment.decideRetake(asTrainee(), requestId, { approve: true })).rejects.toBeInstanceOf(ForbiddenException);
    expect(await prisma.notification.count({ where: { workspaceId } })).toBe(0);
    expect((await prisma.retakeRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('PENDING');
  });

  it('a PM declines: the trainee gets one stored "Retake decided" notice, nobody else gets one', async () => {
    const result = await assessment.decideRetake(asPm(pmB), requestId, { approve: false });
    expect(result).toEqual({ id: requestId, status: 'REJECTED', expertiseVersion: null });

    const rows = await storedFor(trainee);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: trainee,
      pmId: null,
      title: 'Retake decided',
      message: 'Your PM declined your assessment retake request.',
      link: '/trainee/skill-analysis',
      retakeRequestId: requestId,
      readAt: null,
    });
    expect(await prisma.notification.count({ where: { workspaceId, NOT: { userId: trainee } } })).toBe(0);
  });

  it('the trainee bell lists "Retake decided" once, and the trainee list no longer works out the same decision', async () => {
    const stored = (await bell.list({ workspaceId, userId: trainee }, {})).items;
    expect(stored.map((i) => i.title)).toEqual(['Retake decided']);
    expect(stored[0]).toMatchObject({ category: 'Retake decided', link: '/trainee/skill-analysis' });
    expect(await titlesOf(assessment.inbox(asTrainee()) as Promise<unknown[]>)).toEqual([]);
    // Once it is decided it also leaves the PM list.
    expect(await titlesOf(assessment.inbox(asPm(pmA)) as Promise<unknown[]>)).toEqual([]);
  });

  it('"mark all as read" reads it (a decided retake is not waiting for anything)', async () => {
    await bell.markAllRead({ workspaceId, userId: trainee });
    expect((await bell.unreadCount({ workspaceId, userId: trainee })).count).toBe(0);
    expect((await storedFor(trainee))[0]!.readAt).not.toBeNull();
  });

  it('deciding again changes nothing and sends no second notice', async () => {
    const again = await assessment.decideRetake(asPm(pmA), requestId, { approve: true });
    expect(again).toMatchObject({ id: requestId, status: 'REJECTED' });
    expect(await storedFor(trainee)).toHaveLength(1);
  });

  it('an approval that is refused (previous assessment not graded) leaves the request pending and stores no notice', async () => {
    // `other` has an intake but no graded assessment; a request made behind the service's back stands for a regraded or reopened one.
    const request = await prisma.retakeRequest.create({ data: { workspaceId, userId: other } });
    await expect(assessment.decideRetake(asPm(pmA), request.id, { approve: true })).rejects.toBeInstanceOf(ConflictException);

    expect((await prisma.retakeRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe('PENDING');
    expect(await storedFor(other)).toHaveLength(0);
    expect(await prisma.expertiseVersion.count({ where: { userId: other } })).toBe(1);
  });

  it('a PM approves: the trainee gets "Retake decided" with the link to the About you form, and the retake version is created', async () => {
    await gradeLatest(other);
    const pending = await prisma.retakeRequest.findFirstOrThrow({ where: { workspaceId, userId: other, status: 'PENDING' } });

    const result = await assessment.decideRetake(asPm(pmA), pending.id, { approve: true });
    expect(result).toMatchObject({ id: pending.id, status: 'USED', expertiseVersion: { id: expect.any(String) } });

    const rows = await storedFor(other);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: other,
      message: 'Your PM approved your assessment retake request. Fill in the About you form to start the retake.',
      link: '/trainee/onboarding',
      retakeRequestId: pending.id,
    });
    expect(await prisma.expertiseVersion.count({ where: { userId: other } })).toBe(2);
    expect(await titlesOf(assessment.inbox(asTrainee(other)) as Promise<unknown[]>)).toEqual([]);
  });

  it('a decision made before the notice existed (no stored notice) is still worked out for the trainee', async () => {
    await prisma.retakeRequest.create({ data: { workspaceId, userId: other, status: 'REJECTED', decidedById: pmA, decidedAt: new Date() } });
    expect(await titlesOf(assessment.inbox(asTrainee(other)) as Promise<unknown[]>)).toEqual(['Retake rejected']);
  });
});
