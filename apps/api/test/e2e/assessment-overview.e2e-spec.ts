import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../../src/config/configure-app.js';
import { AssessmentModule } from '../../src/modules/assessment/assessment.module.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('Assessment overview e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('GET /assessment/overview against PostgreSQL', () => {
  const run = randomUUID();
  const pmId = `PM-${run}`;
  const otherPmId = `PM-OTHER-${run}`;
  const ids = { none: `BS-NONE-${run}`, config: `BS-CONFIG-${run}`, wait: `BS-WAIT-${run}`, ready: `BS-READY-${run}`, done: `BS-DONE-${run}`, archived: `BS-ARCH-${run}`, other: `BS-OTHER-${run}` };
  const at = new Date('2026-02-03T04:05:06Z');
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
      DATABASE_URL: url, JWT_ACCESS_SECRET: secret, JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000', MAIL_PROVIDER: 'console',
    });
    prisma = new PrismaService(config);
    workspaceId = (await prisma.workspace.create({ data: { name: 'Overview e2e', slug: run } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'Overview e2e other', slug: `${run}-other` } })).id;
    await prisma.pm.createMany({
      data: [{ id: pmId, ws: workspaceId }, { id: otherPmId, ws: otherWorkspaceId }].map(({ id, ws }) => ({
        pmId: id, workspaceId: ws, name: id, email: `${id}@example.test`,
      })),
    });
    await prisma.user.createMany({
      data: Object.values(ids).map((id) => ({
        userId: id, workspaceId: id === ids.other ? otherWorkspaceId : workspaceId, pmId: id === ids.other ? otherPmId : pmId,
        name: `Name ${id}`, email: `${id}@example.test`, resource: 'TRAINEE' as const, position: 'BACKEND' as const,
        attendanceMode: 'ONLINE' as const, onboardDate: new Date('2026-01-01'), mustChangePassword: false,
        archivedAt: id === ids.archived ? new Date() : null,
      })),
    });
    const common = { joiningRole: 'Backend', experience: 'Beginner', confidence: 'Not sure yet', improvements: [], goals: '' };
    await prisma.expertiseVersion.createMany({
      data: [
        { userId: ids.config, workspaceId, version: 1, status: 'PENDING_CONFIGURATION', startedAt: null, ...common },
        { userId: ids.wait, workspaceId, version: 1, status: 'READY_TO_START', startedAt: null, durationMin: 15, totalMarks: 20, ...common },
        { userId: ids.ready, workspaceId, version: 1, status: 'READY_TO_START', startedAt: null, durationMin: 15, totalMarks: 20, questionsGeneratedAt: at, ...common },
        { userId: ids.done, workspaceId, version: 1, status: 'SUBMITTED', durationMin: 15, totalMarks: 20, questionsGeneratedAt: at, startedAt: at, submittedAt: at, marksObtained: 16, recommendationsGeneratedAt: at, ...common },
        { userId: ids.done, workspaceId, version: 2, status: 'PENDING_CONFIGURATION', startedAt: null, ...common },
        { userId: ids.other, workspaceId: otherWorkspaceId, version: 1, status: 'PENDING_CONFIGURATION', startedAt: null, ...common },
      ],
    });
    const versions = await prisma.expertiseVersion.findMany({ where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } }, select: { id: true, userId: true, version: true } });
    const idOf = (userId: string, version = 1) => versions.find((row) => row.userId === userId && row.version === version)!.id;
    const event = (userId: string, rule: 'AWAY' | 'QUESTION_COPY' | 'ANSWER_PASTE' | 'TAB_HIDDEN', n: number, ws = workspaceId) =>
      Array.from({ length: n }, () => ({ workspaceId: ws, expertiseVersionId: idOf(userId), eventId: randomUUID(), rule, occurredAt: at }));
    await prisma.proctoringViolation.createMany({
      data: [
        ...event(ids.wait, 'AWAY', 2), ...event(ids.wait, 'QUESTION_COPY', 1), ...event(ids.wait, 'TAB_HIDDEN', 9),
        ...event(ids.ready, 'AWAY', 5),
        ...event(ids.config, 'ANSWER_PASTE', 1),
        ...event(ids.other, 'ANSWER_PASTE', 4, otherWorkspaceId),
      ],
    });
    const jwt = new JwtService();
    const token = async (owner: { userId: string } | { pmId: string }, ws: string) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId: ws, tokenHash: randomUUID(), device: 'Overview e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, otherPm, trainee] = await Promise.all([
      token({ pmId }, workspaceId), token({ pmId: otherPmId }, otherWorkspaceId), token({ userId: ids.config }, workspaceId),
    ]);
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, AssessmentModule],
    }).overrideProvider(ConfigService).useValue(config).overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    try {
      for (const ws of [workspaceId, otherWorkspaceId].filter(Boolean)) {
        await prisma.session.deleteMany({ where: { workspaceId: ws } });
        await prisma.proctoringViolation.deleteMany({ where: { workspaceId: ws } });
        await prisma.expertiseVersion.deleteMany({ where: { workspaceId: ws } });
        await prisma.user.deleteMany({ where: { workspaceId: ws } });
        await prisma.pm.deleteMany({ where: { workspaceId: ws } });
        await prisma.workspace.delete({ where: { id: ws } });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const get = (token: string, query = '') =>
    request(app.getHttpServer()).get(`/assessment/overview${query}`).set('Authorization', `Bearer ${token}`);

  it('lets a PM read the latest stage of every active trainee of the workspace', async () => {
    const { body } = await get(pm).expect(200);
    const stages = Object.fromEntries(body.items.map((row: { userId: string; stage: string }) => [row.userId, row.stage]));
    expect(stages).toEqual({
      [ids.none]: 'NO_ASSESSMENT',
      [ids.config]: 'WAITING_FOR_PM_CONFIG',
      [ids.wait]: 'WAITING_FOR_QUESTIONS',
      [ids.ready]: 'READY_TO_START',
      [ids.done]: 'WAITING_FOR_PM_CONFIG',
    });
    expect(body).toMatchObject({ total: 5, capped: false });
    const wait = body.items.find((row: { userId: string }) => row.userId === ids.wait);
    expect(wait).toMatchObject({ durationMin: 15, totalMarks: 20, version: 1, questionsGeneratedAt: null });
  });

  it('shows the integrity signal with the counts of the three browser rules only', async () => {
    const { body } = await get(pm).expect(200);
    const byUser = Object.fromEntries(body.items.map((row: { userId: string; integrity: unknown }) => [row.userId, row.integrity]));
    expect(byUser[ids.none]).toBeNull();
    expect(byUser[ids.wait]).toEqual({ level: 'REVIEW', counts: { AWAY: 2, QUESTION_COPY: 1, ANSWER_PASTE: 0 } });
    expect(byUser[ids.ready]).toEqual({ level: 'HIGH', counts: { AWAY: 5, QUESTION_COPY: 0, ANSWER_PASTE: 0 } });
    expect(byUser[ids.config]).toEqual({ level: 'HIGH', counts: { AWAY: 0, QUESTION_COPY: 0, ANSWER_PASTE: 1 } });
    expect(byUser[ids.done]).toEqual({ level: 'CLEAR', counts: { AWAY: 0, QUESTION_COPY: 0, ANSWER_PASTE: 0 } });
    expect(body.items.every((row: object) => !('level' in row))).toBe(true);
  });

  it('filters by integrity, refuses an unknown value, and never counts another workspace', async () => {
    const review = await get(pm, '?integrity=REVIEW').expect(200);
    expect(review.body.items.map((row: { userId: string }) => row.userId).sort()).toEqual([ids.config, ids.ready, ids.wait].sort());
    const high = await get(pm, '?integrity=HIGH').expect(200);
    expect(high.body.items.map((row: { userId: string }) => row.userId).sort()).toEqual([ids.config, ids.ready].sort());
    await get(pm, '?integrity=CLEAR').expect(400);
    await get(pm, '?integrity=nope').expect(400);
    const other = await get(otherPm, '?integrity=HIGH').expect(200);
    expect(other.body.items.map((row: { userId: string }) => row.userId)).toEqual([ids.other]);
  });

  it('shows the latest version of a retaking trainee, not the first', async () => {
    const { body } = await get(pm, '?search=DONE').expect(200);
    expect(body.items).toEqual([expect.objectContaining({ userId: ids.done, version: 2, stage: 'WAITING_FOR_PM_CONFIG' })]);
  });

  it('filters by stage and pages', async () => {
    const byStage = await get(pm, '?stage=READY_TO_START').expect(200);
    expect(byStage.body.items.map((row: { userId: string }) => row.userId)).toEqual([ids.ready]);
    const paged = await get(pm, '?pageSize=2&page=2').expect(200);
    expect(paged.body).toMatchObject({ page: 2, pageSize: 2, total: 5 });
    expect(paged.body.items).toHaveLength(2);
    await get(pm, '?stage=DONE').expect(400);
  });

  it('refuses a trainee with 403 and no token with 401', async () => {
    await get(trainee).expect(403);
    await request(app.getHttpServer()).get('/assessment/overview').expect(401);
  });

  it('keeps workspaces apart in both directions', async () => {
    const { body } = await get(otherPm).expect(200);
    expect(body.items.map((row: { userId: string }) => row.userId)).toEqual([ids.other]);
    expect(JSON.stringify((await get(pm).expect(200)).body)).not.toContain(ids.other);
  });
});
