/**
 * GET /courses/drafts end to end: the running AI course drafts of the PM's workspace. REAL PostgreSQL.
 * The list reads only: it never builds an ASSEMBLING draft.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CourseModule } from '../../src/modules/course/course.module.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The drafts list e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('GET /courses/drafts against PostgreSQL', () => {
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
    workspaceId = (await prisma.workspace.create({ data: { name: 'Drafts list e2e', slug: `dl-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'Drafts list e2e other', slug: `dl-other-${run}` } })).id;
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
        data: { ...owner, workspaceId: ws, tokenHash: randomUUID(), device: 'drafts list e2e', expiresAt: new Date(Date.now() + 600_000) },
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

  const list = (token: string) => request(app.getHttpServer()).get('/courses/drafts').set('Authorization', `Bearer ${token}`);
  const draft = (ws: string, pm: string, title: string, status: 'OUTLINING' | 'WRITING' | 'ASSEMBLING' | 'DONE', createdAt: string) =>
    prisma.aiCourseDraft.create({
      data: { workspaceId: ws, requestedByPmId: pm, title, status, moduleCount: 2, lessonsPerModule: 2, createdAt: new Date(createdAt) },
    });

  it('answers an empty list when nothing is running', async () => {
    expect((await list(pm).expect(200)).body).toEqual([]);
  });

  it('lists only the open drafts of the workspace, newest first, with the lessons ready', async () => {
    const oldest = await draft(workspaceId, pmId, 'Docker', 'OUTLINING', '2026-12-01T10:00:00Z');
    const writing = await draft(workspaceId, pmId, 'React', 'WRITING', '2026-12-02T10:00:00Z');
    const assembling = await draft(workspaceId, pmId, 'Node', 'ASSEMBLING', '2026-12-03T10:00:00Z');
    await draft(workspaceId, pmId, 'Finished', 'DONE', '2026-12-04T10:00:00Z');
    await draft(otherWorkspaceId, otherPmId, 'Elsewhere', 'WRITING', '2026-12-05T10:00:00Z');
    await prisma.aiCourseLessonDraft.createMany({
      data: [
        { draftId: writing.id, workspaceId, moduleIndex: 0, lessonIndex: 0, title: 'One', status: 'READY' },
        { draftId: writing.id, workspaceId, moduleIndex: 0, lessonIndex: 1, title: 'Two', status: 'READY' },
        { draftId: writing.id, workspaceId, moduleIndex: 1, lessonIndex: 0, title: 'Three', status: 'WRITING' },
      ],
    });

    const body = (await list(pm).expect(200)).body as { draftId: string; title: string; status: string; createdAt: string; lessonsReady: number; lessonsTotal: number; waitingLong: boolean }[];
    expect(body).toEqual([
      { draftId: assembling.id, title: 'Node', status: 'ASSEMBLING', createdAt: '2026-12-03T10:00:00.000Z', lessonsReady: 0, lessonsTotal: 4, waitingLong: false },
      { draftId: writing.id, title: 'React', status: 'WRITING', createdAt: '2026-12-02T10:00:00.000Z', lessonsReady: 2, lessonsTotal: 4, waitingLong: false },
      { draftId: oldest.id, title: 'Docker', status: 'OUTLINING', createdAt: '2026-12-01T10:00:00.000Z', lessonsReady: 0, lessonsTotal: 4, waitingLong: false },
    ]);
  });

  it('does not build an ASSEMBLING draft: it stays ASSEMBLING after the list', async () => {
    await list(pm).expect(200);
    expect(await prisma.aiCourseDraft.count({ where: { workspaceId, title: 'Node', status: 'ASSEMBLING' } })).toBe(1);
    expect(await prisma.aiTask.count({ where: { workspaceId } })).toBe(0);
  });

  it('shows another workspace only its own drafts', async () => {
    const body = (await list(otherPm).expect(200)).body as { title: string }[];
    expect(body.map((d) => d.title)).toEqual(['Elsewhere']);
  });

  it('refuses a trainee with 403 and a request without a token with 401', async () => {
    await list(trainee).expect(403);
    await request(app.getHttpServer()).get('/courses/drafts').expect(401);
  });
});
