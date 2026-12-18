/**
 * Cancel and Retry of the AI tasks of a course draft on /pm/ai-tasks. REAL PostgreSQL.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AiTasksModule } from '../src/modules/ai-tasks/ai-tasks.module.js';
import { CourseModule } from '../src/modules/course/course.module.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The cancel-deletes-draft e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('cancelling a course draft task deletes the draft', () => {
  const run = randomUUID();
  const pmId = `PM-${run}`;
  const otherPmId = `PM-OTHER-${run}`;
  const userId = `BS-${run}`;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let pm: string;
  let otherPm: string;
  let trainee: string;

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
    workspaceId = (await prisma.workspace.create({ data: { name: 'Cancel draft e2e', slug: `cd-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'Cancel draft e2e other', slug: `cd-other-${run}` } })).id;
    await prisma.pm.create({ data: { pmId, workspaceId, name: pmId, email: `${pmId}@example.test` } });
    await prisma.pm.create({ data: { pmId: otherPmId, workspaceId: otherWorkspaceId, name: otherPmId, email: `${otherPmId}@example.test` } });
    await prisma.user.create({
      data: {
        userId, workspaceId, pmId, name: userId, email: `${userId}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
        attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
      },
    });
    const jwt = new JwtService();
    const token = async (owner: { userId: string } | { pmId: string }, ws: string) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId: ws, tokenHash: randomUUID(), device: 'cancel draft e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, otherPm, trainee] = await Promise.all([token({ pmId }, workspaceId), token({ pmId: otherPmId }, otherWorkspaceId), token({ userId }, workspaceId)]);

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, AiTasksModule, CourseModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    try {
      for (const id of [workspaceId, otherWorkspaceId]) {
        if (!id) continue;
        await prisma.aiTaskEvent.deleteMany({ where: { workspaceId: id } });
        await prisma.aiTask.deleteMany({ where: { workspaceId: id } });
        await prisma.aiCourseLessonDraft.deleteMany({ where: { workspaceId: id } });
        await prisma.aiCourseDraft.deleteMany({ where: { workspaceId: id } });
        await prisma.session.deleteMany({ where: { workspaceId: id } });
        await prisma.user.deleteMany({ where: { workspaceId: id } });
        await prisma.pm.deleteMany({ where: { workspaceId: id } });
        await prisma.workspace.delete({ where: { id } });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const cancel = (id: string, token: string) => request(app.getHttpServer()).post(`/pm/ai-tasks/${id}/cancel`).set('Authorization', `Bearer ${token}`);
  const retry = (id: string, token: string) => request(app.getHttpServer()).post(`/pm/ai-tasks/${id}/requeue`).set('Authorization', `Bearer ${token}`);
  const draft = (title: string, status: 'OUTLINING' | 'WRITING' | 'ASSEMBLING' | 'WRITING_ASSESSMENT', ws = workspaceId, by = pmId) =>
    prisma.aiCourseDraft.create({ data: { workspaceId: ws, requestedByPmId: by, title, status, moduleCount: 2, lessonsPerModule: 3 } });
  const task = (kind: 'COURSE_OUTLINE' | 'COURSE_LESSON', targetId: string, status: 'QUEUED' | 'CLAIMED' | 'DONE' = 'QUEUED', ws = workspaceId) =>
    prisma.aiTask.create({ data: { workspaceId: ws, kind, targetId, status } });
  const lessons = (draftId: string, n: number) => Promise.all(Array.from({ length: n }, (_, i) =>
    prisma.aiCourseLessonDraft.create({ data: { draftId, workspaceId, moduleIndex: 0, lessonIndex: i, title: `L${i}`, status: 'WRITING' } })));

  it('cancelling the outline at OUTLINING deletes the draft and keeps the task and its event with the saved request', async () => {
    const d = await draft('Docker', 'OUTLINING');
    const t = await task('COURSE_OUTLINE', d.id);
    await cancel(t.id, pm).expect(201);
    expect(await prisma.aiCourseDraft.count({ where: { id: d.id } })).toBe(0);
    expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('CANCELLED');
    const event = await prisma.aiTaskEvent.findFirstOrThrow({ where: { taskId: t.id, action: 'CANCELLED' } });
    expect(event.detail).toEqual({ draftDiscarded: true, request: { title: 'Docker', moduleCount: 2, lessonsPerModule: 3 } });
    await request(app.getHttpServer()).get(`/courses/drafts/${d.id}`).set('Authorization', `Bearer ${pm}`).expect(404);
    expect((await request(app.getHttpServer()).get('/courses/drafts').set('Authorization', `Bearer ${pm}`).expect(200)).body).toEqual([]);
  });

  it('cancelling a lesson task at WRITING deletes the draft and its lesson drafts and cancels every open task of the draft', async () => {
    const d = await draft('React', 'WRITING');
    const [l1, l2, l3] = await lessons(d.id, 3);
    const outline = await task('COURSE_OUTLINE', d.id, 'DONE');
    const t1 = await task('COURSE_LESSON', l1.id);
    const t2 = await task('COURSE_LESSON', l2.id, 'CLAIMED');
    const t3 = await task('COURSE_LESSON', l3.id);
    await cancel(t1.id, pm).expect(201);
    expect(await prisma.aiCourseDraft.count({ where: { id: d.id } })).toBe(0);
    expect(await prisma.aiCourseLessonDraft.count({ where: { draftId: d.id } })).toBe(0);
    const rows = await prisma.aiTask.findMany({ where: { id: { in: [outline.id, t1.id, t2.id, t3.id] } } });
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({ [outline.id]: 'DONE', [t1.id]: 'CANCELLED', [t2.id]: 'CANCELLED', [t3.id]: 'CANCELLED' });
    expect(await prisma.aiTaskEvent.count({ where: { taskId: { in: [t1.id, t2.id, t3.id] }, action: 'CANCELLED' } })).toBe(3);
  });

  it.each(['ASSEMBLING', 'WRITING_ASSESSMENT'] as const)('cancelling at %s deletes nothing', async (status) => {
    const d = await draft(`Keep ${status}`, status);
    const [l] = await lessons(d.id, 1);
    const t = await task('COURSE_LESSON', l.id);
    await cancel(t.id, pm).expect(201);
    expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('CANCELLED');
    expect(await prisma.aiCourseDraft.count({ where: { id: d.id } })).toBe(1);
    expect(await prisma.aiCourseLessonDraft.count({ where: { draftId: d.id } })).toBe(1);
    const event = await prisma.aiTaskEvent.findFirstOrThrow({ where: { taskId: t.id, action: 'CANCELLED' } });
    expect(event.detail).toBeNull();
  });

  it('retry of the cancelled outline makes a new draft with the same title and counts and a queued outline; twice makes only one', async () => {
    const d = await draft('Kubernetes', 'OUTLINING');
    const t = await task('COURSE_OUTLINE', d.id);
    await cancel(t.id, pm).expect(201);
    const first = (await retry(t.id, pm).expect(201)).body as { id: string; status: string };
    expect(first.status).toBe('QUEUED');
    expect(first.id).not.toBe(t.id);
    const fresh = await prisma.aiTask.findUniqueOrThrow({ where: { id: first.id } });
    expect(fresh).toMatchObject({ kind: 'COURSE_OUTLINE', status: 'QUEUED' });
    expect(fresh.targetId).not.toBe(d.id);
    expect(await prisma.aiCourseDraft.findUniqueOrThrow({ where: { id: fresh.targetId } })).toMatchObject({
      title: 'Kubernetes', moduleCount: 2, lessonsPerModule: 3, status: 'OUTLINING', requestedByPmId: pmId,
    });
    const second = (await retry(t.id, pm).expect(201)).body as { id: string };
    expect(second.id).toBe(first.id);
    expect(await prisma.aiCourseDraft.count({ where: { workspaceId, title: 'Kubernetes' } })).toBe(1);
    expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('CANCELLED');
    expect(await prisma.aiTaskEvent.count({ where: { taskId: t.id, action: 'REQUEUED' } })).toBe(2);
  });

  it('retry of a cancelled lesson task of a deleted draft is refused with the plain message', async () => {
    const d = await draft('Vue', 'WRITING');
    const [l] = await lessons(d.id, 1);
    const t = await task('COURSE_LESSON', l.id);
    await cancel(t.id, pm).expect(201);
    const response = await retry(t.id, pm).expect(409);
    expect(response.body.message).toBe('This draft was discarded. Generate the course again from the Learning Roadmap.');
    expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('CANCELLED');
  });

  it('retry of a FAILED outline behaves as before: the same task is queued again', async () => {
    const d = await draft('Svelte', 'OUTLINING');
    const t = await prisma.aiTask.create({ data: { workspaceId, kind: 'COURSE_OUTLINE', targetId: d.id, status: 'FAILED', attempts: 3 } });
    const body = (await retry(t.id, pm).expect(201)).body as { id: string; status: string };
    expect(body).toEqual({ id: t.id, status: 'QUEUED' });
  });

  it('retry is refused while a draft with the same title is already running', async () => {
    const d = await draft('Angular', 'OUTLINING');
    const t = await task('COURSE_OUTLINE', d.id);
    await cancel(t.id, pm).expect(201);
    await draft('angular', 'OUTLINING');
    await retry(t.id, pm).expect(409);
  });

  it('is PM only and keeps workspaces apart', async () => {
    const d = await draft('Go', 'WRITING');
    const t = await task('COURSE_OUTLINE', d.id);
    await cancel(t.id, trainee).expect(403);
    await cancel(t.id, otherPm).expect(404);
    await request(app.getHttpServer()).post(`/pm/ai-tasks/${t.id}/cancel`).expect(401);
    expect(await prisma.aiCourseDraft.count({ where: { id: d.id } })).toBe(1);
    expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('QUEUED');
  });
});
