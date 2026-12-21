/**
 * A trainee reads only the courses assigned to them, against REAL PostgreSQL: GET /courses (PM only), GET /courses/:id, GET /courses/slug/:slug and GET /courses/lessons/:lessonId answer 404 for a course that is not assigned. A PM is unchanged.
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
import { SupabaseStorageService } from '../src/modules/course/supabase-storage.service.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The trainee course visibility e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('trainee course visibility against PostgreSQL', () => {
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
  let otherTrainee: string;
  const otherUserId = `BS-OTHER-${run}`;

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
    workspaceId = (await prisma.workspace.create({ data: { name: 'Visibility e2e', slug: `vis-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'Visibility e2e other', slug: `vis-other-${run}` } })).id;
    await prisma.pm.create({ data: { pmId, workspaceId, name: pmId, email: `${pmId}@example.test` } });
    await prisma.pm.create({ data: { pmId: otherPmId, workspaceId: otherWorkspaceId, name: otherPmId, email: `${otherPmId}@example.test` } });
    await prisma.user.create({
      data: {
        userId, workspaceId, pmId, name: userId, email: `${userId}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
        attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
      },
    });
    await prisma.user.create({
      data: {
        userId: otherUserId, workspaceId: otherWorkspaceId, pmId: otherPmId, name: otherUserId, email: `${otherUserId}@example.test`, resource: 'TRAINEE',
        position: 'BACKEND', attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
      },
    });
    const jwt = new JwtService();
    const token = async (owner: { userId: string } | { pmId: string }, ws: string) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId: ws, tokenHash: randomUUID(), device: 'visibility e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, otherPm, trainee, otherTrainee] = await Promise.all([
      token({ pmId }, workspaceId), token({ pmId: otherPmId }, otherWorkspaceId), token({ userId }, workspaceId), token({ userId: otherUserId }, otherWorkspaceId),
    ]);

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, CourseModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma)
      .overrideProvider(SupabaseStorageService).useValue({ downloadLessonMarkdown: async () => '# The lesson' }).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    try {
      for (const id of [workspaceId, otherWorkspaceId]) {
        if (!id) continue;
        await prisma.lessonProgress.deleteMany({ where: { workspaceId: id } });
        await prisma.courseAssignment.deleteMany({ where: { workspaceId: id } });
        await prisma.lessonContent.deleteMany({ where: { workspaceId: id } });
        await prisma.courseModule.deleteMany({ where: { workspaceId: id } });
        await prisma.finalAssessment.deleteMany({ where: { workspaceId: id } });
        await prisma.course.deleteMany({ where: { workspaceId: id } });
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

  const get = (path: string, token: string) => request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);
  const makeCourse = async (ws: string, title: string) => {
    const course = await prisma.course.create({ data: { workspaceId: ws, title, slug: `${title}-${run}`.toLowerCase(), description: 'd', isApproved: false } });
    const module = await prisma.courseModule.create({ data: { workspaceId: ws, courseId: course.id, title: 'M1', order: 1 } });
    const lesson = await prisma.lessonContent.create({
      data: { workspaceId: ws, moduleId: module.id, title: 'L1', order: 1, filePath: `${ws}/${course.id}/${randomUUID()}.md`, references: [] },
    });
    return { course, lesson };
  };

  it('a trainee reads a course, its slug and its lesson when it is assigned to them', async () => {
    const mine = await makeCourse(workspaceId, 'Assigned');
    await prisma.courseAssignment.create({ data: { workspaceId, courseId: mine.course.id, userId, assignedById: pmId } });
    expect((await get(`/courses/${mine.course.id}`, trainee).expect(200)).body.id).toBe(mine.course.id);
    expect((await get(`/courses/slug/${mine.course.slug}`, trainee).expect(200)).body.id).toBe(mine.course.id);
    expect((await get(`/courses/lessons/${mine.lesson.id}`, trainee).expect(200)).body.markdown).toBe('# The lesson');
  });

  it('a trainee gets 404 on every read of a course that is not assigned to them, even a new one that is not approved', async () => {
    const other = await makeCourse(workspaceId, 'Unassigned');
    expect(other.course.isApproved).toBe(false);
    await get(`/courses/${other.course.id}`, trainee).expect(404);
    await get(`/courses/slug/${other.course.slug}`, trainee).expect(404);
    await get(`/courses/lessons/${other.lesson.id}`, trainee).expect(404);
    await get('/courses/does-not-exist', trainee).expect(404);
  });

  it('a trainee assigned a different course still gets 404 on this one', async () => {
    const other = await prisma.course.findFirstOrThrow({ where: { workspaceId, title: 'Unassigned' } });
    const mine = await prisma.course.findFirstOrThrow({ where: { workspaceId, title: 'Assigned' } });
    expect(await prisma.courseAssignment.count({ where: { userId, courseId: mine.id } })).toBe(1);
    await get(`/courses/${other.id}`, trainee).expect(404);
  });

  it('the course list is PM only: 403 for a trainee, the whole catalog for the PM', async () => {
    await get('/courses', trainee).expect(403);
    const list = (await get('/courses', pm).expect(200)).body as { title: string }[];
    expect(list.map((c) => c.title).sort()).toEqual(['Assigned', 'Unassigned']);
  });

  it('a PM reads any course of the workspace without an assignment', async () => {
    const other = await prisma.course.findFirstOrThrow({ where: { workspaceId, title: 'Unassigned' } });
    const lesson = await prisma.lessonContent.findFirstOrThrow({ where: { workspaceId, module: { courseId: other.id } } });
    await get(`/courses/${other.id}`, pm).expect(200);
    await get(`/courses/slug/${other.slug}`, pm).expect(200);
    await get(`/courses/lessons/${lesson.id}`, pm).expect(200);
  });

  it('a trainee and a PM of another workspace get 404 on a course of this workspace', async () => {
    const other = await prisma.course.findFirstOrThrow({ where: { workspaceId, title: 'Assigned' } });
    const lesson = await prisma.lessonContent.findFirstOrThrow({ where: { workspaceId, module: { courseId: other.id } } });
    await get(`/courses/${other.id}`, otherPm).expect(404);
    await get(`/courses/slug/${other.slug}`, otherPm).expect(404);
    await get(`/courses/lessons/${lesson.id}`, otherPm).expect(404);
    await get(`/courses/${other.id}`, otherTrainee).expect(404);
    await get(`/courses/slug/${other.slug}`, otherTrainee).expect(404);
    await get(`/courses/lessons/${lesson.id}`, otherTrainee).expect(404);
  });

  it('the trainee answer has the due date of their own assignment (null without one); the PM answer has none', async () => {
    const dated = await makeCourse(workspaceId, 'Dated');
    const undated = await makeCourse(workspaceId, 'Undated');
    await prisma.courseAssignment.create({ data: { workspaceId, courseId: dated.course.id, userId, assignedById: pmId, dueDate: new Date('2099-01-31T00:00:00.000Z') } });
    await prisma.courseAssignment.create({ data: { workspaceId, courseId: undated.course.id, userId, assignedById: pmId } });
    expect((await get(`/courses/${dated.course.id}`, trainee).expect(200)).body.dueDate).toBe('2099-01-31');
    expect((await get(`/courses/${undated.course.id}`, trainee).expect(200)).body).toMatchObject({ dueDate: null });
    expect((await get(`/courses/${dated.course.id}`, pm).expect(200)).body).not.toHaveProperty('dueDate');
  });
});
