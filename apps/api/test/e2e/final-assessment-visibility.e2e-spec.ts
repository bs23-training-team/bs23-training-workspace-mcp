/**
 * The final assessment of a course is the trainee's only while the course is assigned to them (/me/final-assessments), against REAL PostgreSQL.
 * Unassigned: 404 on get, start, answers, events and submit, and the list hides it. A Progress Check (no course) is unaffected. Assigning again restores access.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AiAssessmentModule } from '../../src/modules/ai-assessment/ai-assessment.module.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The final assessment visibility e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('final assessment of a course follows the assignment against PostgreSQL', () => {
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
    workspaceId = (await prisma.workspace.create({ data: { name: 'FA visibility e2e', slug: `fav-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'FA visibility e2e other', slug: `fav-other-${run}` } })).id;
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
        data: { ...owner, workspaceId: ws, tokenHash: randomUUID(), device: 'fa visibility e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, otherPm, trainee] = await Promise.all([token({ pmId }, workspaceId), token({ pmId: otherPmId }, otherWorkspaceId), token({ userId }, workspaceId)]);

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, AiAssessmentModule],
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
        await prisma.finalAssessmentEvent.deleteMany({ where: { workspaceId: id } });
        await prisma.finalAssessment.deleteMany({ where: { workspaceId: id } });
        await prisma.courseAssignment.deleteMany({ where: { workspaceId: id } });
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

  const call = (method: 'get' | 'post' | 'put', path: string, token = trainee) =>
    request(app.getHttpServer())[method](`/me/final-assessments${path}`).set('Authorization', `Bearer ${token}`);
  const setup = { candidate: { fullName: 'A', employeeId: 'E', totalExperience: 'x' }, topics: ['Git'], depth: 'INTERMEDIATE', durationMin: 30, topicExperience: 't', types: ['AUTO'] };
  const questions = [{ id: 1, type: 'MCQ', topic: 'Git', text: 'Rebase?', options: ['a', 'b', 'c', 'd'], correctOption: 2, expectedPoints: [] }];
  const row = (courseId: string | null) =>
    prisma.finalAssessment.create({
      data: {
        workspaceId, userId, createdById: pmId, period: courseId ? 'COURSE' : 'WEEKLY', courseId,
        periodStart: new Date('2026-12-01'), periodEnd: new Date('2026-12-07'), assessmentDate: new Date('2026-12-07'), durationMin: 30,
        setup: setup as never, questions: questions as never, answers: [] as never, status: 'IN_PROGRESS', startedAt: new Date(),
      },
    });
  let courseId: string;
  let courseRow: string;
  let checkRow: string;

  it('is readable while the course is assigned, and the list shows it with the Progress Check', async () => {
    courseId = (await prisma.course.create({ data: { workspaceId, title: 'Git', slug: `git-${run}`, description: 'd', finalAssessmentDurationMin: 30 } })).id;
    courseRow = (await row(courseId)).id;
    checkRow = (await row(null)).id;
    await prisma.courseAssignment.create({ data: { workspaceId, courseId, userId, assignedById: pmId } });
    await call('get', `/${courseRow}`).expect(200);
    expect(((await call('get', '').expect(200)).body as { id: string }[]).map((r) => r.id).sort()).toEqual([courseRow, checkRow].sort());
    expect((await call('put', `/${courseRow}/answers`).send({ answers: [] })).status).not.toBe(404);
  });

  it('answers 404 on get, start, answers, events and submit once the course is unassigned, and the list hides the row', async () => {
    await prisma.courseAssignment.deleteMany({ where: { courseId, userId } });
    await call('get', `/${courseRow}`).expect(404);
    await call('post', `/${courseRow}/start`).expect(404);
    await call('put', `/${courseRow}/answers`).send({ answers: [] }).expect(404);
    await call('post', `/${courseRow}/events`).send({ type: 'AWAY' }).expect(404);
    await call('post', `/${courseRow}/submit`).expect(404);
    expect(((await call('get', '').expect(200)).body as { id: string }[]).map((r) => r.id)).toEqual([checkRow]);
    expect(await prisma.finalAssessment.count({ where: { id: courseRow } })).toBe(1);
    expect((await prisma.finalAssessment.findUniqueOrThrow({ where: { id: courseRow } })).status).toBe('IN_PROGRESS');
  });

  it('leaves a Progress Check (no course) alone', async () => {
    await call('get', `/${checkRow}`).expect(200);
  });

  it('gives the row back when the course is assigned again', async () => {
    await prisma.courseAssignment.create({ data: { workspaceId, courseId, userId, assignedById: pmId } });
    await call('get', `/${courseRow}`).expect(200);
    expect(((await call('get', '').expect(200)).body as { id: string }[]).map((r) => r.id)).toContain(courseRow);
  });

  it('refuses a PM on the trainee routes (403)', async () => {
    await call('get', `/${courseRow}`, pm).expect(403);
    await call('get', `/${courseRow}`, otherPm).expect(403);
  });
});
