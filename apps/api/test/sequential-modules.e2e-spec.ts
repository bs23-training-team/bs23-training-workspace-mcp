/**
 * Modules unlock in order, against REAL PostgreSQL: the server refuses a locked module on every learner path, topic states
 * SELF_DONE and SKIPPED never unlock the next one, PMs are never locked, and an assignment queues no lesson quiz.
 * The migration that cancels the open LESSON_QUIZ tasks is run against seeded rows.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CourseModule } from '../src/modules/course/course.module.js';
import { SupabaseStorageService } from '../src/modules/course/supabase-storage.service.js';
import { LearningModule } from '../src/modules/learning/learning.module.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('Sequential modules e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

const LOCKED = 'Finish the previous module to unlock this one.';

describe.skipIf(!url)('sequential modules against PostgreSQL', () => {
  const run = randomUUID();
  const pmId = `PM-${run}`;
  const userId = `BS-${run}`;
  let workspaceId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let pm: string;
  let learner: string;
  let courseId: string;
  let modules: string[] = [];
  let lessons: string[] = [];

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
    workspaceId = (await prisma.workspace.create({ data: { name: 'Sequential e2e', slug: `seq-${run}` } })).id;
    await prisma.pm.create({ data: { pmId, workspaceId, name: pmId, email: `${pmId}@example.test` } });
    await prisma.user.create({
      data: {
        userId, workspaceId, pmId, name: userId, email: `${userId}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
        attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
      },
    });
    const jwt = new JwtService();
    const token = async (owner: { userId: string } | { pmId: string }) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId, tokenHash: randomUUID(), device: 'seq e2e', expiresAt: new Date(Date.now() + 600_000) },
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
    const storage = app.get(SupabaseStorageService);

    courseId = (await prisma.course.create({ data: { workspaceId, title: `Seq ${run.slice(0, 8)}`, slug: `seq-${run.slice(0, 8)}`, description: 'd', targetSkills: [], isApproved: true, finalAssessment: [], finalAssessmentDurationMin: 48 } })).id;
    const layout = [['Basics', 2], ['Going further', 1], ['Wrap up', 1]] as const;
    for (const [i, [title, count]] of layout.entries()) {
      const moduleId = (await prisma.courseModule.create({ data: { workspaceId, courseId, title, order: i + 1 } })).id;
      modules.push(moduleId);
      for (let l = 0; l < count; l++) {
        const lesson = await prisma.lessonContent.create({
          data: { workspaceId, moduleId, title: `${title} ${l + 1}`, order: l + 1, filePath: `${workspaceId}/${courseId}/${randomUUID()}.md`, references: [] },
        });
        await storage.uploadLessonMarkdown(lesson.filePath, `# ${lesson.title}\n\nContent.`);
        lessons.push(lesson.id);
      }
    }
  }, 30_000);

  afterAll(async () => {
    try {
      if (workspaceId) {
        await prisma.aiTaskEvent.deleteMany({ where: { workspaceId } });
        await prisma.aiTask.deleteMany({ where: { workspaceId } });
        await prisma.completionEvent.deleteMany({ where: { workspaceId } });
        await prisma.lessonProgress.deleteMany({ where: { workspaceId } });
        await prisma.learnerTopicState.deleteMany({ where: { workspaceId } });
        await prisma.session.deleteMany({ where: { workspaceId } });
        await prisma.notification.deleteMany({ where: { workspaceId } });
        await prisma.courseAssignment.deleteMany({ where: { workspaceId } });
        await prisma.lessonContent.deleteMany({ where: { workspaceId } });
        await prisma.courseModule.deleteMany({ where: { workspaceId } });
        await prisma.course.deleteMany({ where: { workspaceId } });
        await prisma.user.deleteMany({ where: { workspaceId } });
        await prisma.pm.deleteMany({ where: { workspaceId } });
        await prisma.workspace.delete({ where: { id: workspaceId } });
        await rm(join(process.cwd(), '.local-storage', workspaceId), { recursive: true, force: true });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const http = (method: 'get' | 'post' | 'put', path: string, token: string) =>
    request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
  const complete = (lessonId: string) => http('post', `/learning/lessons/${lessonId}/complete`, learner).send({});
  /** No route sets a topic state any more; states already in the data are written here. */
  const setTopicState = (moduleId: string, state: 'SELF_DONE' | 'SKIPPED') =>
    prisma.learnerTopicState.upsert({
      where: { userId_moduleId: { userId, moduleId } },
      create: { workspaceId, userId, moduleId, state },
      update: { state },
    });
  const roadmap = async () => (await http('get', `/learning/roadmap/${courseId}`, learner).expect(200)).body as { topics: { id: string; locked: boolean }[] };

  it('an assignment queues no LESSON_QUIZ task', async () => {
    await http('post', `/courses/${courseId}/assignments`, pm).send({ userId }).expect(201);
    expect(await prisma.aiTask.count({ where: { workspaceId } })).toBe(0);
  });

  it('the roadmap marks module 1 open and the others locked', async () => {
    expect((await roadmap()).topics.map((t) => t.locked)).toEqual([false, true, true]);
    const course = (await http('get', `/courses/${courseId}`, learner).expect(200)).body as { modules: { id: string; locked: boolean; completed: boolean }[] };
    expect(course.modules.map((m) => [m.locked, m.completed])).toEqual([[false, false], [true, false], [true, false]]);
  });

  it('a learner cannot open, read or complete anything in module 2 before module 1 is complete', async () => {
    const m2 = modules[1];
    const l3 = lessons[2];
    const topic = await http('get', `/learning/roadmap/${courseId}/topics/${m2}`, learner).expect(403);
    expect(topic.body.message).toBe(LOCKED);
    expect((await http('get', `/learning/roadmap/${courseId}/lessons/${l3}`, learner).expect(403)).body.message).toBe(LOCKED);
    expect((await http('get', `/courses/lessons/${l3}`, learner).expect(403)).body.message).toBe(LOCKED);
    expect((await complete(l3).expect(403)).body.message).toBe(LOCKED);
    expect(await prisma.lessonProgress.count({ where: { workspaceId } })).toBe(0);
    expect(await prisma.learnerTopicState.count({ where: { workspaceId } })).toBe(0);
    // Module 1 is open.
    await http('get', `/courses/lessons/${lessons[0]}`, learner).expect(200);
    await http('get', `/learning/roadmap/${courseId}/topics/${modules[0]}`, learner).expect(200);
  });

  it('SELF_DONE and SKIPPED on module 1 (states already in the data) do not unlock module 2', async () => {
    for (const state of ['SELF_DONE', 'SKIPPED'] as const) {
      await setTopicState(modules[0], state);
      expect((await roadmap()).topics.map((t) => t.locked)).toEqual([false, true, true]);
      await complete(lessons[2]).expect(403);
    }
  });

  it('a PM can read every module and lesson', async () => {
    for (const lessonId of lessons) await http('get', `/courses/lessons/${lessonId}`, pm).expect(200);
    const course = (await http('get', `/courses/${courseId}`, pm).expect(200)).body as { modules: Record<string, unknown>[] };
    expect(course.modules).toHaveLength(3);
    expect(course.modules.every((m) => !('locked' in m))).toBe(true);
  });

  it('completing every lesson of module 1 opens module 2, and only module 2', async () => {
    await complete(lessons[0]).expect(201);
    expect((await roadmap()).topics.map((t) => t.locked)).toEqual([false, true, true]);
    await complete(lessons[1]).expect(201);
    expect((await roadmap()).topics.map((t) => t.locked)).toEqual([false, false, true]);

    await http('get', `/learning/roadmap/${courseId}/topics/${modules[1]}`, learner).expect(200);
    await http('get', `/courses/lessons/${lessons[2]}`, learner).expect(200);
    await complete(lessons[2]).expect(201);
    await setTopicState(modules[1], 'SKIPPED');
    // Module 3 follows module 2's lessons.
    expect((await roadmap()).topics.map((t) => t.locked)).toEqual([false, false, false]);
    const course = (await http('get', `/courses/${courseId}`, learner).expect(200)).body as { modules: { completed: boolean }[] };
    expect(course.modules.map((m) => m.completed)).toEqual([true, true, false]);
    await http('get', `/courses/lessons/${lessons[3]}`, learner).expect(200);
  });

  it('the migration cancels open LESSON_QUIZ tasks, with one CANCELLED event each, and touches nothing else', async () => {
    const make = (kind: 'LESSON_QUIZ' | 'COURSE_OUTLINE', status: 'QUEUED' | 'CLAIMED' | 'DONE' | 'FAILED') =>
      prisma.aiTask.create({ data: { workspaceId, kind, targetId: randomUUID(), status } });
    const [queued, claimed, done, failed, other] = [
      await make('LESSON_QUIZ', 'QUEUED'), await make('LESSON_QUIZ', 'CLAIMED'), await make('LESSON_QUIZ', 'DONE'),
      await make('LESSON_QUIZ', 'FAILED'), await make('COURSE_OUTLINE', 'QUEUED'),
    ];

    const sql = await readFile(join(process.cwd(), 'prisma/migrations/20261214090000_cancel_lesson_quiz_tasks/migration.sql'), 'utf-8');
    await prisma.$executeRawUnsafe(sql);

    const status = async (id: string) => (await prisma.aiTask.findUniqueOrThrow({ where: { id } })).status;
    expect([await status(queued.id), await status(claimed.id), await status(done.id), await status(failed.id), await status(other.id)])
      .toEqual(['CANCELLED', 'CANCELLED', 'DONE', 'FAILED', 'QUEUED']);
    const events = await prisma.aiTaskEvent.findMany({ where: { workspaceId } });
    expect(events.map((e) => e.taskId).toSorted((a, b) => a.localeCompare(b))).toEqual([claimed.id, queued.id].toSorted((a, b) => a.localeCompare(b)));
    expect(events.every((e) => e.action === 'CANCELLED')).toBe(true);
    expect(events.every((e) => e.pmId === null && e.tokenId === null)).toBe(true);

    // Running it again changes nothing.
    await prisma.$executeRawUnsafe(sql);
    expect(await prisma.aiTaskEvent.count({ where: { workspaceId } })).toBe(2);
  });
});
