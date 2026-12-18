/**
 * DELETE /courses/drafts/:id end to end: a PM discards a running AI course draft. REAL PostgreSQL.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CourseModule } from '../src/modules/course/course.module.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The draft discard e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('DELETE /courses/drafts/:id against PostgreSQL', () => {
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
    workspaceId = (await prisma.workspace.create({ data: { name: 'Draft discard e2e', slug: `dd-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'Draft discard e2e other', slug: `dd-other-${run}` } })).id;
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
        data: { ...owner, workspaceId: ws, tokenHash: randomUUID(), device: 'draft discard e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, otherPm, trainee] = await Promise.all([token({ pmId }, workspaceId), token({ pmId: otherPmId }, otherWorkspaceId), token({ userId }, workspaceId)]);

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, CourseModule],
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

  const discard = (id: string, token: string) =>
    request(app.getHttpServer()).delete(`/courses/drafts/${id}`).set('Authorization', `Bearer ${token}`);
  const draft = (ws: string, by: string, title: string, status: 'OUTLINING' | 'WRITING' | 'ASSEMBLING' | 'WRITING_ASSESSMENT') =>
    prisma.aiCourseDraft.create({ data: { workspaceId: ws, requestedByPmId: by, title, status, moduleCount: 1, lessonsPerModule: 2 } });

  it('discards a WRITING draft: open tasks become CANCELLED with an event, lesson drafts go, the task rows stay', async () => {
    const d = await draft(workspaceId, pmId, 'Docker', 'WRITING');
    const [l1, l2] = await Promise.all([0, 1].map((i) =>
      prisma.aiCourseLessonDraft.create({ data: { draftId: d.id, workspaceId, moduleIndex: 0, lessonIndex: i, title: `L${i}`, status: i === 0 ? 'READY' : 'WRITING' } })));
    const done = await prisma.aiTask.create({ data: { workspaceId, kind: 'COURSE_OUTLINE', targetId: d.id, status: 'DONE' } });
    const queued = await prisma.aiTask.create({ data: { workspaceId, kind: 'COURSE_LESSON', targetId: l1.id, status: 'QUEUED' } });
    const claimed = await prisma.aiTask.create({ data: { workspaceId, kind: 'COURSE_LESSON', targetId: l2.id, status: 'CLAIMED', claimedByPmId: pmId, claimedAt: new Date() } });
    const unrelated = await prisma.aiTask.create({ data: { workspaceId, kind: 'COURSE_OUTLINE', targetId: randomUUID(), status: 'QUEUED' } });

    await discard(d.id, pm).expect(204);

    expect(await prisma.aiCourseDraft.count({ where: { id: d.id } })).toBe(0);
    expect(await prisma.aiCourseLessonDraft.count({ where: { draftId: d.id } })).toBe(0);
    const tasks = await prisma.aiTask.findMany({ where: { id: { in: [done.id, queued.id, claimed.id, unrelated.id] } }, orderBy: { createdAt: 'asc' } });
    expect(tasks.map((t) => t.status)).toEqual(['DONE', 'CANCELLED', 'CANCELLED', 'QUEUED']);
    const events = await prisma.aiTaskEvent.findMany({ where: { taskId: { in: [queued.id, claimed.id] }, action: 'CANCELLED' } });
    expect(events).toHaveLength(2);
    expect(events.every((e) => e.pmId === pmId)).toBe(true);
    await discard(d.id, pm).expect(404);
  });

  it('discards an OUTLINING draft and frees its title for a new draft', async () => {
    const d = await draft(workspaceId, pmId, 'Kubernetes', 'OUTLINING');
    await prisma.aiTask.create({ data: { workspaceId, kind: 'COURSE_OUTLINE', targetId: d.id, status: 'QUEUED' } });
    await discard(d.id, pm).expect(204);
    await draft(workspaceId, pmId, 'Kubernetes', 'OUTLINING');
  });

  it.each(['ASSEMBLING', 'WRITING_ASSESSMENT'] as const)('answers 409 for a %s draft and deletes nothing', async (status) => {
    const d = await draft(workspaceId, pmId, `Keep ${status}`, status);
    const lesson = await prisma.aiCourseLessonDraft.create({ data: { draftId: d.id, workspaceId, moduleIndex: 0, lessonIndex: 0, title: 'L', status: 'READY' } });
    const response = await discard(d.id, pm).expect(409);
    expect(String(response.body.message)).toContain('nothing was deleted');
    expect(await prisma.aiCourseDraft.count({ where: { id: d.id } })).toBe(1);
    expect(await prisma.aiCourseLessonDraft.count({ where: { id: lesson.id } })).toBe(1);
  });

  it('answers 404 for another workspace and leaves the draft', async () => {
    const d = await draft(workspaceId, pmId, 'Private', 'WRITING');
    await discard(d.id, otherPm).expect(404);
    await discard(randomUUID(), pm).expect(404);
    expect(await prisma.aiCourseDraft.count({ where: { id: d.id } })).toBe(1);
  });

  it('refuses a trainee with 403 and no token with 401', async () => {
    const d = await draft(workspaceId, pmId, 'Trainee try', 'WRITING');
    await discard(d.id, trainee).expect(403);
    await request(app.getHttpServer()).delete(`/courses/drafts/${d.id}`).expect(401);
    expect(await prisma.aiCourseDraft.count({ where: { id: d.id } })).toBe(1);
  });

  it('does not clash with GET drafts/:id', async () => {
    const d = await draft(workspaceId, pmId, 'Still readable', 'WRITING');
    const response = await request(app.getHttpServer()).get(`/courses/drafts/${d.id}`).set('Authorization', `Bearer ${pm}`).expect(200);
    expect(response.body).toMatchObject({ draftId: d.id, status: 'WRITING' });
  });
});
