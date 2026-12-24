/**
 * A course's final assessment is asked for when the course is made, against REAL PostgreSQL: the backfill migration queues only the
 * right courses, a course made with `CourseService.createCourse` queues it once, the PM's course page shows the state, and no question text or right
 * answer reaches a PM or a learner reading a course.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CourseAssessmentService } from '../src/modules/course/course-assessment.service.js';
import { CourseModule } from '../src/modules/course/course.module.js';
import { CourseService } from '../src/modules/course/course.service.js';
import { validAssessmentResult } from '../src/modules/course/course-assessment.fixture.js';
import { LearningModule } from '../src/modules/learning/learning.module.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('Course assessment e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

const SECRET_TEXT = 'SECRET-QUESTION-TEXT';

describe.skipIf(!url)('course final assessment is asked for up front, against PostgreSQL', () => {
  const run = randomUUID();
  const pmId = `PM-${run}`;
  const userId = `BS-${run}`;
  let wsA: string;
  let wsB: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let pm: string;
  let learner: string;

  beforeAll(async () => {
    const secret = randomBytes(48).toString('hex');
    const config = new ConfigService({
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: secret,
      JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000',
      MAIL_PROVIDER: 'console',
    });
    prisma = new PrismaService(config);
    wsA = (await prisma.workspace.create({ data: { name: 'Upfront A', slug: `up-a-${run}` } })).id;
    wsB = (await prisma.workspace.create({ data: { name: 'Upfront B', slug: `up-b-${run}` } })).id;
    await prisma.pm.create({ data: { pmId, workspaceId: wsA, name: pmId, email: `${pmId}@example.test` } });
    await prisma.user.create({
      data: {
        userId, workspaceId: wsA, pmId, name: userId, email: `${userId}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
        attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
      },
    });
    const jwt = new JwtService();
    const token = async (owner: { userId: string } | { pmId: string }) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId: wsA, tokenHash: randomUUID(), device: 'upfront e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, learner] = await Promise.all([token({ pmId }), token({ userId })]);
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, CourseModule, LearningModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    try {
      const where = { workspaceId: { in: [wsA, wsB].filter(Boolean) } };
      await prisma.aiTaskEvent.deleteMany({ where });
      await prisma.aiTask.deleteMany({ where });
      await prisma.courseAssignment.deleteMany({ where });
      await prisma.lessonContent.deleteMany({ where });
      await prisma.courseModule.deleteMany({ where });
      await prisma.course.deleteMany({ where });
      await prisma.session.deleteMany({ where });
      await prisma.notification.deleteMany({ where });
      await prisma.user.deleteMany({ where });
      await prisma.pm.deleteMany({ where });
      await prisma.workspace.deleteMany({ where: { id: { in: [wsA, wsB].filter(Boolean) } } });
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const http = (method: 'get' | 'post', path: string, token: string) =>
    request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
  const tasksOf = (courseId: string) => prisma.aiTask.findMany({ where: { kind: 'COURSE_ASSESSMENT', targetId: courseId } });
  const stateOf = async (courseId: string) => (await http('get', `/courses/${courseId}/final-assessment`, pm).expect(200)).body;

  async function course(workspaceId: string, name: string, options: { lessons?: number; set?: boolean } = {}) {
    const id = (await prisma.course.create({
      data: {
        workspaceId, title: `${name} ${run.slice(0, 8)}`, slug: `${name}-${run.slice(0, 8)}`.toLowerCase(), description: 'd', targetSkills: [], isApproved: true,
        ...(options.set ? { finalAssessment: validAssessmentResult(['M1']).questions as never, finalAssessmentDurationMin: 48 } : {}),
      },
    })).id;
    const moduleId = (await prisma.courseModule.create({ data: { workspaceId, courseId: id, title: 'M1', order: 1 } })).id;
    for (let i = 0; i < (options.lessons ?? 1); i++) {
      await prisma.lessonContent.create({ data: { workspaceId, moduleId, title: `L${i}`, order: i + 1, filePath: `${workspaceId}/${id}/${randomUUID()}.md`, references: [] } });
    }
    return id;
  }
  const task = (workspaceId: string, courseId: string, status: 'QUEUED' | 'CLAIMED' | 'DONE' | 'FAILED' | 'CANCELLED') =>
    prisma.aiTask.create({ data: { workspaceId, kind: 'COURSE_ASSESSMENT', targetId: courseId, status } });

  it('the backfill migration queues only the courses that need it, once', async () => {
    const needs = await course(wsA, 'Needs');
    const noLesson = await course(wsA, 'Empty', { lessons: 0 });
    const hasSet = await course(wsA, 'HasSet', { set: true });
    const queued = await course(wsA, 'Queued');
    const claimed = await course(wsA, 'Claimed');
    const done = await course(wsA, 'Done');
    const failed = await course(wsA, 'Failed');
    const cancelled = await course(wsA, 'Cancelled');
    const otherWorkspace = await course(wsB, 'Other');
    await task(wsA, queued, 'QUEUED');
    await task(wsA, claimed, 'CLAIMED');
    await task(wsA, done, 'DONE');
    await task(wsA, failed, 'FAILED');
    await task(wsA, cancelled, 'CANCELLED');

    // The migration runs on every course of the database; the test limits it to its own two workspaces so other test files are not touched.
    const sql = await readFile(join(process.cwd(), 'prisma/migrations/20261216090000_backfill_course_assessment_tasks/migration.sql'), 'utf8');
    const marker = 'WHERE c."finalAssessment" IS NULL';
    expect(sql).toContain(marker);
    const mine = sql.replace(marker, `WHERE c."workspaceId" IN ('${wsA}', '${wsB}') AND c."finalAssessment" IS NULL`);
    await prisma.$executeRawUnsafe(mine);

    const count = async (id: string) => (await tasksOf(id)).length;
    expect(await Promise.all([needs, noLesson, hasSet, queued, claimed, done, failed, cancelled, otherWorkspace].map(count))).toEqual([1, 0, 0, 1, 1, 1, 2, 2, 1]);
    const [fresh] = await tasksOf(needs);
    expect(fresh).toMatchObject({ workspaceId: wsA, kind: 'COURSE_ASSESSMENT', status: 'QUEUED', attempts: 0 });
    expect((await tasksOf(otherWorkspace))[0]).toMatchObject({ workspaceId: wsB, status: 'QUEUED' });
    const events = await prisma.aiTaskEvent.findMany({ where: { taskId: fresh!.id } });
    expect(events).toEqual([expect.objectContaining({ action: 'CREATED', detail: { reason: 'backfill' }, workspaceId: wsA, pmId: null })]);
    expect(await prisma.aiTask.count({ where: { id: { in: (await tasksOf(failed)).map((t) => t.id) }, status: 'QUEUED' } })).toBe(1);

    // Running it again changes nothing.
    await prisma.$executeRawUnsafe(mine);
    expect(await Promise.all([needs, failed, cancelled, otherWorkspace].map(count))).toEqual([1, 2, 2, 1]);
  });

  it('a course made with CourseService.createCourse queues the task once; a course without a lesson queues nothing', async () => {
    const make = (title: string, lessons: { title: string; order: number }[]) =>
      app.get(CourseService, { strict: false }).createCourse(wsA, {
        title, slug: title.toLowerCase().replace(/\s+/g, '-'), description: 'd', targetSkills: [], createdById: pmId, modules: [{ title: 'Basics', order: 1, lessons }],
      });
    const request = (courseId: string) => app.get(CourseAssessmentService, { strict: false }).requestForNewCourse(wsA, courseId, pmId);
    const made = await make(`New course ${run.slice(0, 8)}`, [{ title: 'Intro', order: 1 }, { title: 'More', order: 2 }]);
    await request(made.id);
    expect(await tasksOf(made.id)).toEqual([expect.objectContaining({ status: 'QUEUED', workspaceId: wsA })]);
    expect(await stateOf(made.id)).toEqual({ state: 'WRITING', questionCount: null, durationMin: null });
    await request(made.id);
    expect(await tasksOf(made.id)).toHaveLength(1);

    const empty = await make(`No lessons ${run.slice(0, 8)}`, []);
    await request(empty.id);
    expect(await tasksOf(empty.id)).toHaveLength(0);
    expect(await stateOf(empty.id)).toEqual({ state: 'NONE', questionCount: null, durationMin: null });
  });

  it('the PM course page shows writing, failed and ready, with counts only', async () => {
    const id = await course(wsA, 'State');
    expect(await stateOf(id)).toEqual({ state: 'NONE', questionCount: null, durationMin: null });
    const open = await task(wsA, id, 'QUEUED');
    expect((await stateOf(id)).state).toBe('WRITING');
    await prisma.aiTask.update({ where: { id: open.id }, data: { status: 'FAILED' } });
    expect((await stateOf(id)).state).toBe('FAILED');
    await prisma.course.update({
      where: { id },
      data: { finalAssessment: validAssessmentResult(['M1']).questions.map((q) => ({ ...q, text: SECRET_TEXT })) as never, finalAssessmentDurationMin: 48 },
    });
    expect(await stateOf(id)).toEqual({ state: 'READY', questionCount: 12, durationMin: 48 });
    await http('get', `/courses/${id}/final-assessment`, learner).expect(403);
    await http('get', `/courses/${randomUUID()}/final-assessment`, pm).expect(404);
  });

  it('no question text or right answer reaches a PM or a learner reading a course', async () => {
    const id = await course(wsA, 'Leak', { set: true });
    await prisma.course.update({
      where: { id },
      data: { finalAssessment: validAssessmentResult(['M1']).questions.map((q) => ({ ...q, text: SECRET_TEXT })) as never },
    });
    await prisma.courseAssignment.create({ data: { workspaceId: wsA, courseId: id, userId, assignedById: pmId } });
    for (const [path, token] of [
      [`/courses/${id}`, pm], [`/courses/${id}`, learner],
      ['/courses', pm], [`/courses/${id}/final-assessment`, pm], ['/learning/roadmap', learner], [`/learning/roadmap/${id}`, learner],
    ] as const) {
      const text = JSON.stringify((await http('get', path, token).expect(200)).body);
      for (const forbidden of [SECRET_TEXT, 'correctOption', 'expectedPoints', 'Alpha']) expect(text, `${path} leaked ${forbidden}`).not.toContain(forbidden);
    }
  });
});
