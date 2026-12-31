/**
 * The course XP, against REAL PostgreSQL and the real routes (real guards, real sessions):
 *
 * - A learner completes every lesson of a module (in any order): one AWARDED VERIFIED_MODULE event, the topic is MASTERED, one TOPIC_MASTERED
 *   event, and the modules mastered percentage is above 0. A repeat completion gives nothing. A PM Reverse takes the XP back and the topic
 *   stays MASTERED; no second event is made for the same learner and module, even after the Reverse.
 * - A PM confirms a course final with READY_FOR_INDUSTRY (70 or more): one AWARDED FINAL_ASSESSMENT event. A second confirm is a 409 and makes
 *   no second event. A lower verdict gives none.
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
import { CourseModule } from '../../src/modules/course/course.module.js';
import { GrowthCoreModule } from '../../src/modules/growth-core/index.js';
import { LearningModule } from '../../src/modules/learning/learning.module.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('Course XP e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

type XpEvent = { id: string; source: string; status: string; amount: number; evidence: string };
type Roadmap = { progress: { masteryPct: number; mastered: number; topics: number }; topics: { id: string; state: string }[] };

describe.skipIf(!url)('course XP against PostgreSQL', () => {
  const run = randomUUID();
  const short = run.slice(0, 8);
  const [pmId, moduleLearner, finalLearner, lowLearner] = ['PM', 'LM', 'LF', 'LL'].map((n) => `${n}-${short}`) as [string, string, string, string];
  let workspaceId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let tokens: Record<string, string>;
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
    workspaceId = (await prisma.workspace.create({ data: { name: 'Course XP e2e', slug: `cxp-${short}` } })).id;
    await prisma.pm.create({ data: { pmId, workspaceId, name: pmId, email: `${pmId}@example.test` } });
    for (const userId of [moduleLearner, finalLearner, lowLearner]) {
      await prisma.user.create({
        data: {
          userId, workspaceId, pmId, name: userId, email: `${userId}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
          attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
        },
      });
    }
    const jwt = new JwtService();
    const token = async (owner: { userId: string } | { pmId: string }) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId, tokenHash: randomUUID(), device: 'course xp e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    tokens = {
      pm: await token({ pmId }),
      module: await token({ userId: moduleLearner }),
      final: await token({ userId: finalLearner }),
      low: await token({ userId: lowLearner }),
    };

    const testing = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, CourseModule, LearningModule, AiAssessmentModule, GrowthCoreModule],
    })
      .overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma)
      .compile();
    app = testing.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();

    courseId = (await prisma.course.create({ data: { workspaceId, title: `Course XP ${short}`, slug: `cxp-${short}`, description: 'd', targetSkills: [] } })).id;
    // Module 1 has two lessons, module 2 has one.
    for (const [i, count] of [2, 1].entries()) {
      const moduleId = (await prisma.courseModule.create({ data: { workspaceId, courseId, title: `Module ${i + 1}`, order: i + 1 } })).id;
      modules.push(moduleId);
      for (let l = 0; l < count; l++) {
        const lesson = await prisma.lessonContent.create({
          data: { workspaceId, moduleId, title: `M${i + 1} lesson ${l + 1}`, order: l + 1, filePath: `${workspaceId}/${courseId}/${randomUUID()}.md`, references: [] },
        });
        lessons.push(lesson.id);
      }
    }
    for (const userId of [moduleLearner, finalLearner, lowLearner]) {
      await prisma.courseAssignment.create({ data: { workspaceId, courseId, userId, assignedById: pmId } });
    }
  }, 30_000);

  afterAll(async () => {
    try {
      if (workspaceId) {
        await prisma.xpReview.deleteMany({ where: { workspaceId } });
        await prisma.xpEvent.deleteMany({ where: { workspaceId } });
        await prisma.streak.deleteMany({ where: { workspaceId } });
        await prisma.aiTaskEvent.deleteMany({ where: { workspaceId } });
        await prisma.aiTask.deleteMany({ where: { workspaceId } });
        await prisma.finalAssessmentEvent.deleteMany({ where: { workspaceId } });
        await prisma.finalAssessment.deleteMany({ where: { workspaceId } });
        await prisma.completionEvent.deleteMany({ where: { workspaceId } });
        await prisma.lessonProgress.deleteMany({ where: { workspaceId } });
        await prisma.learnerTopicState.deleteMany({ where: { workspaceId } });
        await prisma.session.deleteMany({ where: { workspaceId } });
        await prisma.notification.deleteMany({ where: { workspaceId } });
        await prisma.courseAssignment.deleteMany({ where: { workspaceId } });
        await prisma.lessonContent.deleteMany({ where: { workspaceId } });
        await prisma.courseModule.deleteMany({ where: { workspaceId } });
        await prisma.course.deleteMany({ where: { workspaceId } });
        await prisma.xpRule.deleteMany({ where: { workspaceId } });
        await prisma.user.deleteMany({ where: { workspaceId } });
        await prisma.pm.deleteMany({ where: { workspaceId } });
        await prisma.workspace.delete({ where: { id: workspaceId } });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const http = (method: 'get' | 'post', path: string, token: string) =>
    request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
  const complete = (lessonId: string) => http('post', `/learning/lessons/${lessonId}/complete`, tokens.module!).send({});
  const roadmap = async () => (await http('get', `/learning/roadmap/${courseId}`, tokens.module!).expect(200)).body as Roadmap;
  const xpOf = (userId: string, source: string) => prisma.xpEvent.findMany({ where: { workspaceId, userId, source: source as never }, orderBy: { createdAt: 'asc' } });
  const myEvents = async (token: string) => ((await http('get', '/me/xp-events', token).expect(200)).body as { events: XpEvent[] }).events;
  const awardedXp = async (token: string) => ((await http('get', '/me/growth', token).expect(200)).body as { awardedXp: number }).awardedXp;
  const topicStates = (userId: string) => prisma.learnerTopicState.findMany({ where: { userId }, orderBy: { moduleId: 'asc' } });
  const masteredEvents = (userId: string) => prisma.completionEvent.count({ where: { workspaceId, userId, type: 'TOPIC_MASTERED' } });

  describe('a learner completes every lesson of a module', () => {
    it('gives nothing while a lesson of the module is still open', async () => {
      await complete(lessons[1]!).expect(201); // the last lesson of module 1 first: any order
      expect(await xpOf(moduleLearner, 'VERIFIED_MODULE')).toHaveLength(0);
      expect(await topicStates(moduleLearner)).toHaveLength(0);
      expect(await masteredEvents(moduleLearner)).toBe(0);
      expect((await roadmap()).progress).toMatchObject({ masteryPct: 0, mastered: 0 });
      expect(await awardedXp(tokens.module!)).toBe(0);
    });

    it('adds the module XP at once, masters the topic and shows a percentage above 0', async () => {
      await complete(lessons[0]!).expect(201);

      const events = await xpOf(moduleLearner, 'VERIFIED_MODULE');
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ status: 'AWARDED', amount: 10, key: `module:${moduleLearner}:${modules[0]}` });
      expect(events[0]!.evidence).toBe('Module completed: Module 1');
      expect(await awardedXp(tokens.module!)).toBe(10);
      expect((await myEvents(tokens.module!)).map((e) => [e.source, e.status])).toEqual([['VERIFIED_MODULE', 'AWARDED']]);

      const states = await topicStates(moduleLearner);
      expect(states.map((s) => [s.moduleId, s.state])).toEqual([[modules[0], 'MASTERED']]);
      expect(await masteredEvents(moduleLearner)).toBe(1);

      const body = await roadmap();
      expect(body.progress.masteryPct).toBe(50); // one of two modules
      expect(body.progress.masteryPct).toBeGreaterThan(0);
      expect(body.progress.mastered).toBe(1);
      expect(body.topics.map((t) => t.state)).toEqual(['MASTERED', 'NOT_STARTED']);
    });

    it('gives nothing for a repeat completion', async () => {
      for (const lessonId of [lessons[0]!, lessons[1]!]) {
        expect((await complete(lessonId).expect(201)).body).toMatchObject({ completed: false });
      }
      expect(await xpOf(moduleLearner, 'VERIFIED_MODULE')).toHaveLength(1);
      expect(await masteredEvents(moduleLearner)).toBe(1);
      expect(await awardedXp(tokens.module!)).toBe(10);
    });

    it('takes the XP back on a PM Reverse and leaves the topic MASTERED', async () => {
      const [event] = await xpOf(moduleLearner, 'VERIFIED_MODULE');
      const stateBefore = (await topicStates(moduleLearner))[0]!;
      await http('post', `/pm/xp-events/${event!.id}/decision`, tokens.pm!).send({ status: 'REVERSED' }).expect(400); // a reason is always needed
      await http('post', `/pm/xp-events/${event!.id}/decision`, tokens.pm!).send({ status: 'REVERSED', reason: 'Completed by mistake' }).expect(201);

      expect((await xpOf(moduleLearner, 'VERIFIED_MODULE'))[0]).toMatchObject({ status: 'REVERSED', reason: 'Completed by mistake' });
      expect(await awardedXp(tokens.module!)).toBe(0);

      // Learning is not told and nothing in it changes.
      const stateAfter = (await topicStates(moduleLearner))[0]!;
      expect(stateAfter).toMatchObject({ state: 'MASTERED', moduleId: modules[0] });
      expect(stateAfter.updatedAt).toEqual(stateBefore.updatedAt);
      expect(await masteredEvents(moduleLearner)).toBe(1);
      expect((await roadmap()).progress).toMatchObject({ masteryPct: 50, mastered: 1 });
    });

    it('never makes a second event for the same learner and module, even after the Reverse', async () => {
      await complete(lessons[0]!).expect(201);
      await complete(lessons[1]!).expect(201);
      const events = await xpOf(moduleLearner, 'VERIFIED_MODULE');
      expect(events).toHaveLength(1);
      expect(events[0]!.status).toBe('REVERSED');
      expect(await awardedXp(tokens.module!)).toBe(0);
    });

    it('pays the next module on its own: one event per learner and module', async () => {
      await complete(lessons[2]!).expect(201);
      const events = await xpOf(moduleLearner, 'VERIFIED_MODULE');
      expect(events.map((e) => [e.key, e.status])).toEqual([
        [`module:${moduleLearner}:${modules[0]}`, 'REVERSED'],
        [`module:${moduleLearner}:${modules[1]}`, 'AWARDED'],
      ]);
      expect(await awardedXp(tokens.module!)).toBe(10);
      expect((await roadmap()).progress).toMatchObject({ masteryPct: 100, mastered: 2 });
    });

    it('does not touch the XP of another learner', async () => {
      expect(await prisma.xpEvent.count({ where: { workspaceId, userId: { in: [finalLearner, lowLearner] } } })).toBe(0);
    });
  });

  describe('a PM confirms a course final', () => {
    const report = (scores: [number, number]) => ({
      score: 0,
      verdict: 'NEED_IMPROVEMENT',
      transcript: [
        { questionId: 2, type: 'THEORY', topic: 'Git', question: 'Explain merge.', options: [], correctOption: null, answer: 'A merge has two parents.', score: scores[0], comment: 'Agent comment.' },
        { questionId: 3, type: 'HANDS_ON', topic: 'Git', question: 'Resolve a conflict.', options: [], correctOption: null, answer: 'Edit the markers.', score: scores[1], comment: 'Agent comment.' },
      ],
      aiUse: { likelihood: 'LOW', signals: [], protections: [], disclaimer: '' },
      gaps: [], lessonPlan: [], summary: 'Agent summary.',
    });
    const submittedFinal = (userId: string) =>
      prisma.finalAssessment.create({
        data: {
          workspaceId, userId, createdById: pmId, period: 'COURSE', courseId,
          periodStart: new Date('2026-12-01'), periodEnd: new Date('2026-12-07'), assessmentDate: new Date('2026-12-07'), durationMin: 30,
          setup: { candidate: { fullName: userId, employeeId: userId, totalExperience: 'In training' }, topics: ['Git'], depth: 'INTERMEDIATE', durationMin: 30, topicExperience: 'tasks', types: ['AUTO'] },
          questions: [], answers: [], status: 'SUBMITTED', startedAt: new Date(), submittedAt: new Date(), submitReason: 'MANUAL',
          report: report([50, 50]) as never, agentReport: report([50, 50]) as never,
        },
      });
    const confirm = (id: string, a: number, b: number) =>
      http('post', `/pm/ai-assessment/assessments/${id}/confirm`, tokens.pm!).send({ marks: [{ questionId: 2, score: a, comment: 'ok' }, { questionId: 3, score: b, comment: 'ok' }] });

    it('gives the XP once for READY_FOR_INDUSTRY (70 or more), and a repeat confirm is a 409 with no second event', async () => {
      const { id } = await submittedFinal(finalLearner);
      expect(await xpOf(finalLearner, 'FINAL_ASSESSMENT')).toHaveLength(0);

      const confirmed = (await confirm(id, 70, 70).expect(201)).body as { score: number; report: { verdict: string } };
      expect(confirmed.score).toBe(70);
      expect(confirmed.report.verdict).toBe('READY_FOR_INDUSTRY');

      const events = await xpOf(finalLearner, 'FINAL_ASSESSMENT');
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ status: 'AWARDED', amount: 40, key: `final:${finalLearner}:${id}` });
      expect(await awardedXp(tokens.final!)).toBe(40);
      expect((await myEvents(tokens.final!)).map((e) => [e.source, e.status])).toEqual([['FINAL_ASSESSMENT', 'AWARDED']]);

      await confirm(id, 100, 100).expect(409);
      expect(await xpOf(finalLearner, 'FINAL_ASSESSMENT')).toHaveLength(1);
      expect(await awardedXp(tokens.final!)).toBe(40);
    });

    it('gives no XP for a lower verdict', async () => {
      const { id } = await submittedFinal(lowLearner);
      const confirmed = (await confirm(id, 69, 69).expect(201)).body as { report: { verdict: string } };
      expect(confirmed.report.verdict).toBe('NEED_IMPROVEMENT');
      expect(await xpOf(lowLearner, 'FINAL_ASSESSMENT')).toHaveLength(0);
      expect(await prisma.xpEvent.count({ where: { workspaceId, userId: lowLearner } })).toBe(0);
    });
  });
});
