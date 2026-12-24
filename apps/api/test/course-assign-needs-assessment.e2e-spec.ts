/**
 * A course can be assigned only once its final assessment is written, against REAL PostgreSQL: 409 without a set (an AI course or one
 * made with `CourseService.createCourse`), allowed with one, and an assignment that already exists is left alone.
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
import { CourseService } from '../src/modules/course/course.service.js';
import { validAssessmentResult } from '../src/modules/course/course-assessment.fixture.js';
import { LearningModule } from '../src/modules/learning/learning.module.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('Course assign e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

const REFUSED = "This course's final assessment is not written yet.";

describe.skipIf(!url)('assigning a course needs its final assessment, against PostgreSQL', () => {
  const run = randomUUID();
  const pmId = `PM-${run}`;
  const users = [`U1-${run}`, `U2-${run}`];
  let workspaceId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let pm: string;
  let learner: string;

  beforeAll(async () => {
    const secret = randomBytes(48).toString('hex');
    const config = new ConfigService({
      DATABASE_URL: url, JWT_ACCESS_SECRET: secret, JWT_REFRESH_SECRET: randomBytes(48).toString('hex'), WEB_APP_URL: 'http://localhost:3000', MAIL_PROVIDER: 'console',
    });
    prisma = new PrismaService(config);
    workspaceId = (await prisma.workspace.create({ data: { name: 'Assign e2e', slug: `asg-${run}` } })).id;
    await prisma.pm.create({ data: { pmId, workspaceId, name: pmId, email: `${pmId}@example.test` } });
    for (const userId of users) {
      await prisma.user.create({
        data: {
          userId, workspaceId, pmId, name: userId, email: `${userId}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
          attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
        },
      });
    }
    const jwt = new JwtService();
    const token = async (owner: { userId: string } | { pmId: string }) => {
      const session = await prisma.session.create({ data: { ...owner, workspaceId, tokenHash: randomUUID(), device: 'asg e2e', expiresAt: new Date(Date.now() + 600_000) } });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, learner] = await Promise.all([token({ pmId }), token({ userId: users[1]! })]);
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, CourseModule, LearningModule],
    }).overrideProvider(ConfigService).useValue(config).overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    try {
      if (workspaceId) {
        const where = { workspaceId };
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
        await prisma.workspace.delete({ where: { id: workspaceId } });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const http = (method: 'get' | 'post', path: string, token: string) => request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
  const assign = (courseId: string, userId: string) => http('post', `/courses/${courseId}/assignments`, pm).send({ userId });
  async function course(name: string, set: boolean) {
    const id = (await prisma.course.create({
      data: {
        workspaceId, title: `${name} ${run.slice(0, 8)}`, slug: `${name}-${run.slice(0, 8)}`.toLowerCase(), description: 'd', targetSkills: [], isApproved: true,
        ...(set ? { finalAssessment: validAssessmentResult(['M1']).questions as never, finalAssessmentDurationMin: 48 } : {}),
      },
    })).id;
    const moduleId = (await prisma.courseModule.create({ data: { workspaceId, courseId: id, title: 'M1', order: 1 } })).id;
    await prisma.lessonContent.create({ data: { workspaceId, moduleId, title: 'L1', order: 1, filePath: `${workspaceId}/${id}/l.md`, references: [] } });
    return id;
  }

  it('refuses a course without its final assessment (409), and creates nothing', async () => {
    const id = await course('NoSet', false);
    expect((await assign(id, users[0]!).expect(409)).body.message).toBe(REFUSED);
    expect(await prisma.courseAssignment.count({ where: { courseId: id } })).toBe(0);
    expect(await prisma.notification.count({ where: { workspaceId, userId: users[0] } })).toBe(0);
  });

  it('refuses a course made with CourseService.createCourse until the set is written, then allows it', async () => {
    const made = await app.get(CourseService, { strict: false }).createCourse(workspaceId, {
      title: `New course ${run.slice(0, 8)}`, slug: `new-course-${run.slice(0, 8)}`, description: 'd', targetSkills: [], createdById: pmId,
      modules: [{ title: 'Basics', order: 1, lessons: [{ title: 'Intro', order: 1 }] }],
    });
    await assign(made.id, users[0]!).expect(409);
    await prisma.course.update({ where: { id: made.id }, data: { finalAssessment: validAssessmentResult(['Basics']).questions as never, finalAssessmentDurationMin: 48 } });
    await assign(made.id, users[0]!).expect(201);
    expect(await prisma.courseAssignment.count({ where: { courseId: made.id, userId: users[0] } })).toBe(1);
  });

  it('allows a course with its final assessment', async () => {
    const id = await course('WithSet', true);
    await assign(id, users[0]!).expect(201);
    expect(await prisma.courseAssignment.count({ where: { courseId: id } })).toBe(1);
  });

  it('leaves an assignment that already exists alone, and the learner still sees the course', async () => {
    const id = await course('Existing', false);
    const before = await prisma.courseAssignment.create({ data: { workspaceId, courseId: id, userId: users[1]!, assignedById: pmId } });
    const again = await assign(id, users[1]!);
    expect(again.status).toBeLessThan(300);
    expect(again.body.id).toBe(before.id);
    expect(await prisma.courseAssignment.count({ where: { courseId: id } })).toBe(1);
    const roadmap = (await http('get', '/learning/roadmap', learner).expect(200)).body as { courses: { id: string }[] };
    expect(roadmap.courses.map((c) => c.id)).toContain(id);
  });

  it('the course list tells the PM which courses cannot be assigned yet', async () => {
    const list = (await http('get', '/courses', pm).expect(200)).body as { title: string; finalAssessmentDurationMin: number | null }[];
    expect(list.find((c) => c.title.startsWith('NoSet'))!.finalAssessmentDurationMin).toBeNull();
    expect(list.find((c) => c.title.startsWith('WithSet'))!.finalAssessmentDurationMin).toBe(48);
    expect(JSON.stringify(list)).not.toContain('correctOption');
  });
});
