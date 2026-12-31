/**
 * The suggested courses board end to end (GET assessment/suggestions, POST assessment/suggestions/assign). REAL PostgreSQL.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AssessmentModule } from '../../src/modules/assessment/assessment.module.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The suggested courses e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('suggested courses board against PostgreSQL', () => {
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
    workspaceId = (await prisma.workspace.create({ data: { name: 'Suggested e2e', slug: `sg-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'Suggested e2e other', slug: `sg-other-${run}` } })).id;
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
        data: { ...owner, workspaceId: ws, tokenHash: randomUUID(), device: 'suggested e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, otherPm, trainee] = await Promise.all([token({ pmId }, workspaceId), token({ pmId: otherPmId }, otherWorkspaceId), token({ userId }, workspaceId)]);

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, AssessmentModule],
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
        await prisma.recommendation.deleteMany({ where: { workspaceId: id } });
        await prisma.expertiseVersion.deleteMany({ where: { workspaceId: id } });
      }
      for (const id of [workspaceId, otherWorkspaceId]) {
        if (!id) continue;
        await prisma.notification.deleteMany({ where: { workspaceId: id } });
        await prisma.courseAssignment.deleteMany({ where: { workspaceId: id } });
        await prisma.recommendation.deleteMany({ where: { workspaceId: id } });
        await prisma.expertiseVersion.deleteMany({ where: { workspaceId: id } });
        await prisma.aiCourseLessonDraft.deleteMany({ where: { workspaceId: id } });
        await prisma.aiCourseDraft.deleteMany({ where: { workspaceId: id } });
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

  const get = (token: string) => request(app.getHttpServer()).get('/assessment/suggestions').set('Authorization', `Bearer ${token}`);
  const assign = (token: string, body: object) =>
    request(app.getHttpServer()).post('/assessment/suggestions/assign').set('Authorization', `Bearer ${token}`).send(body);
  const trainee2 = `BS2-${run}`;
  const archived = `BS3-${run}`;
  let versionNo = 0;
  const suggest = async (ws: string, userId: string, proposedTitle: string, priority: 'HIGH' | 'MEDIUM' | 'LOW' = 'MEDIUM') => {
    const version = await prisma.expertiseVersion.create({
      data: { workspaceId: ws, userId, version: ++versionNo, joiningRole: 'BACKEND', experience: 'Beginner', confidence: 'Not confident', improvements: [], goals: 'e2e' },
    });
    return prisma.recommendation.create({
      data: { workspaceId: ws, userId, expertiseVersionId: version.id, proposedTitle, proposedSkill: 'React', reason: 'e2e', priority },
    });
  };
  const addUser = (id: string, extra: object = {}) =>
    prisma.user.create({
      data: {
        userId: id, workspaceId, pmId, name: id, email: `${id}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
        attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false, ...extra,
      },
    });
  type Item = { key: string; state: string; priority: string; canAssign: boolean; courseId?: string; trainees: { userId: string; assigned: boolean }[] };

  it('is PM only', async () => {
    await get(trainee).expect(403);
    await assign(trainee, { courseId: 'x', userIds: [userId] }).expect(403);
    await request(app.getHttpServer()).get('/assessment/suggestions').expect(401);
  });

  it('answers an empty list, then groups by normalized title with the highest priority, excluding archived trainees', async () => {
    expect((await get(pm).expect(200)).body).toEqual({ items: [] });
    await addUser(trainee2);
    await addUser(archived, { archivedAt: new Date() });
    await suggest(workspaceId, userId, 'React  Basics', 'LOW');
    await suggest(workspaceId, trainee2, ' react basics', 'HIGH');
    await suggest(workspaceId, archived, 'React Basics', 'HIGH');
    await suggest(otherWorkspaceId, userId, 'Elsewhere');
    const { items } = (await get(pm).expect(200)).body as { items: Item[] };
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: 'react basics', state: 'PROPOSAL', priority: 'HIGH' });
    expect(items[0]?.trainees.map((t) => t.userId).sort()).toEqual([userId, trainee2].sort());
    expect(((await get(otherPm).expect(200)).body as { items: Item[] }).items).toEqual([]);
  });

  it('is WRITING while a draft is open, and READY once the course exists', async () => {
    const draft = await prisma.aiCourseDraft.create({
      data: { workspaceId, requestedByPmId: pmId, title: 'react basics', status: 'WRITING', moduleCount: 1, lessonsPerModule: 2 },
    });
    let item = ((await get(pm).expect(200)).body as { items: Item[] }).items[0];
    expect(item).toMatchObject({ state: 'WRITING', canAssign: false });
    await prisma.aiCourseDraft.update({ where: { id: draft.id }, data: { status: 'DONE' } });
    const course = await prisma.course.create({
      data: { workspaceId, title: 'React Basics', slug: `react-${run}`, description: 'd', finalAssessmentDurationMin: null },
    });
    item = ((await get(pm).expect(200)).body as { items: Item[] }).items[0];
    expect(item).toMatchObject({ state: 'READY', canAssign: false, courseId: course.id });
  });

  it('answers 409 while the final assessment is missing, 400 for a stranger, then assigns once and is idempotent', async () => {
    const course = await prisma.course.findFirstOrThrow({ where: { workspaceId, title: 'React Basics' } });
    await assign(pm, { courseId: course.id, userIds: [userId] }).expect(409);
    await prisma.course.update({ where: { id: course.id }, data: { finalAssessmentDurationMin: 30 } });
    await assign(pm, { courseId: course.id, userIds: [userId, archived] }).expect(400);
    await assign(pm, { courseId: course.id, userIds: [userId, 'NOBODY'] }).expect(400);
    await assign(otherPm, { courseId: course.id, userIds: [userId] }).expect(400);
    expect(await prisma.courseAssignment.count({ where: { courseId: course.id } })).toBe(0);

    const first = await assign(pm, { courseId: course.id, userIds: [userId], dueDate: '2099-01-31' }).expect(200);
    expect(first.body).toEqual({ assigned: 1, skipped: 0 });
    const recs = await prisma.recommendation.findMany({ where: { workspaceId, userId } });
    expect(recs[0]).toMatchObject({ status: 'APPROVED', courseId: course.id, approvedById: pmId });
    expect(recs[0]?.approvedAt).toBeInstanceOf(Date);

    const again = await assign(pm, { courseId: course.id, userIds: [userId, trainee2] }).expect(200);
    expect(again.body).toEqual({ assigned: 1, skipped: 1 });
    expect(await prisma.courseAssignment.count({ where: { courseId: course.id } })).toBe(2);
  });

  it('no longer lists approved suggestions', async () => {
    expect(((await get(pm).expect(200)).body as { items: Item[] }).items).toEqual([]);
  });

  it('leaves out a trainee who was assigned from the course card, and the item once nobody is left', async () => {
    const course = await prisma.course.create({
      data: { workspaceId, title: 'Card Assigned', slug: `card-${run}`, description: 'd', finalAssessmentDurationMin: 30 },
    });
    await suggest(workspaceId, userId, 'Card Assigned');
    await suggest(workspaceId, trainee2, 'Card Assigned');
    await prisma.courseAssignment.create({ data: { workspaceId, courseId: course.id, userId, assignedById: pmId } });
    let item = ((await get(pm).expect(200)).body as { items: Item[] }).items.find((i) => i.key === 'card assigned');
    expect(item?.trainees.map((t) => t.userId)).toEqual([trainee2]);
    expect(item?.state).toBe('READY');
    await prisma.courseAssignment.create({ data: { workspaceId, courseId: course.id, userId: trainee2, assignedById: pmId } });
    item = ((await get(pm).expect(200)).body as { items: Item[] }).items.find((i) => i.key === 'card assigned');
    expect(item).toBeUndefined();
  });
  const dismiss = (token: string, body: object) =>
    request(app.getHttpServer()).post('/assessment/suggestions/dismiss').set('Authorization', `Bearer ${token}`).send(body);
  const boardKeys = async (token: string) => ((await get(token).expect(200)).body as { items: Item[] }).items.map((i) => i.key);

  it('dismiss is PM only, 404 for an unknown title or another workspace, and 400 for a bad body', async () => {
    const row = await suggest(workspaceId, userId, 'Dismiss Me');
    await dismiss(trainee, { key: 'dismiss me' }).expect(403);
    await dismiss(pm, { key: 'nothing here' }).expect(404);
    await dismiss(otherPm, { key: 'dismiss me' }).expect(404);
    await dismiss(pm, {}).expect(400);
    await dismiss(pm, { key: 'dismiss me', extra: 1 }).expect(400);
    expect((await prisma.recommendation.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('SUGGESTED');
  });

  it('dismisses every suggestion of the title, keeps the rows, and the title does not come back on the board', async () => {
    const second = await suggest(workspaceId, trainee2, ' dismiss  me');
    expect(await boardKeys(pm)).toContain('dismiss me');
    const res = await dismiss(pm, { key: 'dismiss me' }).expect(200);
    expect(res.body).toEqual({ dismissed: 2 });
    expect(await boardKeys(pm)).not.toContain('dismiss me');
    expect(await prisma.recommendation.count({ where: { workspaceId, proposedTitle: { contains: 'dismiss', mode: 'insensitive' }, status: 'DISMISSED' } })).toBe(2);
    expect((await prisma.recommendation.findUniqueOrThrow({ where: { id: second.id } })).userId).toBe(trainee2);
    await dismiss(pm, { key: 'dismiss me' }).expect(404);
  });

  it('refuses with 409 while a draft of the title is open, and changes nothing', async () => {
    await suggest(workspaceId, userId, 'Being Written');
    await prisma.aiCourseDraft.create({ data: { workspaceId, requestedByPmId: pmId, title: 'being written', status: 'WRITING', moduleCount: 1, lessonsPerModule: 2 } });
    await dismiss(pm, { key: 'being written' }).expect(409);
    expect(await boardKeys(pm)).toContain('being written');
  });
});
