import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { vi } from 'vitest';
import type { UserResource } from '../src/generated/prisma/enums.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { AssessmentModule } from '../src/modules/assessment/assessment.module.js';
import { proposalEvidence, validateCourseSuggestions } from '../src/modules/assessment/expertise-course-proposals.js';
import { ExpertiseResultsPipeline } from '../src/modules/assessment/expertise-results-pipeline.js';
import { ExpertiseSubmissionJob } from '../src/modules/assessment/expertise-submission.job.js';
import { ExpertiseSubmissionService } from '../src/modules/assessment/expertise-submission.service.js';
import { AiTaskService } from '../src/modules/ai-tasks/ai-task.service.js';
import { openRouterJson } from '../src/modules/assessment/openrouter.js';
import type { PlannedQuestion } from '../src/modules/assessment/expertise-question-plan.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('Assessment e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

const form = {
  q1: 'Currently learning',
  q2: ['Web Development'],
  q3: ['Backend'],
  q4: ['SQL'],
  skillAnswers: {
    SQL: {
      q5: 'Understand the basics',
      q6: 'Less than 1 month',
      q7: 'Have studied it but never used it',
    },
  },
  q8: ['No projects yet'],
  q10: { skills: ['SQL'] },
};
const configuration = { durationMin: 15, totalMarks: 20 };

vi.mock('../src/modules/assessment/openrouter.js', () => ({ openRouterJson: vi.fn() }));

it('recommends topics below 80 percent in score order, including all-skipped topics', () => {
  const scores = { React: 70, Docker: 0, SQL: 45, Git: 80, CSS: 85 };
  const questions = Object.keys(scores).map(topic => ({ questionId: topic, topic, marks: 100 }));
  const answers = Object.entries(scores).map(([questionId, score]) => ({
    questionId, marksAwarded: new Prisma.Decimal(score),
  }));
  const evidence = proposalEvidence(questions, answers);
  expect(evidence.map(({ skill, percentage }) => [skill, percentage])).toEqual([
    ['Docker', 0], ['SQL', 45], ['React', 70],
  ]);
  const recommendations = validateCourseSuggestions({ recommendations: [
    { title: 'Docker Basics Practice', skillReference: 1, reason: 'Practise containers.' },
    { title: 'SQL Joins Practice', skillReference: 2, reason: 'Practise database queries.' },
    { title: 'React Hooks Practice', skillReference: 3, reason: 'Practise React hooks.' },
  ] }, evidence);
  expect(recommendations.map(course => course.proposedTitle)).toEqual([
    'Docker Basics Practice', 'SQL Joins Practice', 'React Hooks Practice',
  ]);
  expect(() => validateCourseSuggestions({ recommendations: [] }, evidence)).toThrow();
});

describe.skipIf(!url)('assessment intake HTTP routes against PostgreSQL', () => {
  const run = randomUUID();
  const pmId = `PM-${run}`;
  const otherPmId = `PM-OTHER-${run}`; // a PM of ANOTHER workspace: sees and changes nothing here
  const peerPmId = `PM-PEER-${run}`; // a second PM of the SAME workspace: manages everything here
  const userId = `BS-${run}`;
  const archivedUserId = `BS-ARCHIVED-${run}`;
  const otherUserId = `BS-OTHER-${run}`;
  let workspaceId: string | undefined;
  let otherWorkspaceId: string | undefined;
  let prisma: PrismaService;
  let app: INestApplication;
  let pm: string;
  let otherPm: string;
  let peerPm: string;
  let trainee: string;
  let archived: string;
  let otherTrainee: string;

  beforeAll(async () => {
    const secret = randomBytes(48).toString('hex');
    const config = new ConfigService({
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: secret,
      JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000',
      MAIL_PROVIDER: 'console',
      OPENROUTER_API_KEY: 'test-key',
    });
    prisma = new PrismaService(config);
    const workspace = await prisma.workspace.create({
      data: { name: 'Assessment e2e', slug: run },
    });
    workspaceId = workspace.id;
    const otherWorkspace = await prisma.workspace.create({
      data: { name: 'Assessment e2e other', slug: `${run}-other` },
    });
    otherWorkspaceId = otherWorkspace.id;
    await prisma.pm.createMany({
      data: [
        { id: pmId, ws: workspace.id }, { id: peerPmId, ws: workspace.id }, { id: otherPmId, ws: otherWorkspace.id },
      ].map(({ id, ws }) => ({
        pmId: id, workspaceId: ws, name: id, email: `${id}@example.test`,
      })),
    });
    await prisma.user.createMany({
      data: [userId, archivedUserId, otherUserId].map((id) => ({
        userId: id, workspaceId: workspace.id, pmId, name: id,
        email: `${id}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
        attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'),
        mustChangePassword: false, archivedAt: id === archivedUserId ? new Date() : null,
      })),
    });
    const jwt = new JwtService();
    const token = async (owner: { userId: string } | { pmId: string }) => {
      const session = await prisma.session.create({
        data: {
          ...owner, workspaceId: 'pmId' in owner && owner.pmId === otherPmId ? otherWorkspace.id : workspace.id, tokenHash: randomUUID(), device: 'Assessment e2e',
          expiresAt: new Date(Date.now() + 600_000),
        },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, otherPm, peerPm, trainee, archived, otherTrainee] = await Promise.all([
      token({ pmId }), token({ pmId: otherPmId }), token({ pmId: peerPmId }), token({ userId }), token({ userId: archivedUserId }),
      token({ userId: otherUserId }),
    ]);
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
      for (const ws of [workspaceId, otherWorkspaceId].filter(Boolean) as string[]) {
        await prisma.aiTaskEvent.deleteMany({ where: { workspaceId: ws } });
        await prisma.aiTask.deleteMany({ where: { workspaceId: ws } });
        await prisma.session.deleteMany({ where: { workspaceId: ws } });
        await prisma.notification.deleteMany({ where: { workspaceId: ws } });
        await prisma.recommendation.deleteMany({ where: { workspaceId: ws } });
        await prisma.course.deleteMany({ where: { workspaceId: ws } });
        await prisma.proctoringViolation.deleteMany({ where: { workspaceId: ws } });
        await prisma.expertiseAnswer.deleteMany({ where: { workspaceId: ws } });
        await prisma.expertiseQuestion.deleteMany({ where: { expertiseVersion: { workspaceId: ws } } });
        await prisma.questionOption.deleteMany({ where: { workspaceId: ws } });
        await prisma.question.deleteMany({ where: { workspaceId: ws } });
        await prisma.expertiseTechnologyResult.deleteMany({ where: { workspaceId: ws } });
        await prisma.skill.deleteMany({ where: { workspaceId: ws } });
        await prisma.expertiseVersion.deleteMany({ where: { workspaceId: ws } });
        await prisma.retakeRequest.deleteMany({ where: { workspaceId: ws } });
        await prisma.user.deleteMany({ where: { workspaceId: ws } });
        await prisma.pm.deleteMany({ where: { workspaceId: ws } });
        await prisma.workspace.delete({ where: { id: ws } });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  /** Plays the Claude agent: claims the QUEUED QUESTION_SET task of a version, reads its context and saves a valid set. */
  async function writeQuestionSet(versionId: string) {
    const tasks = app.get(AiTaskService);
    const agent = { workspaceId: workspaceId!, pmId };
    const task = await prisma.aiTask.findFirstOrThrow({
      where: { workspaceId, kind: 'QUESTION_SET', targetId: versionId, status: 'QUEUED' },
    });
    expect((await tasks.claim(agent, task.id)).ok).toBe(true);
    const context = await tasks.readContext(agent, task.id);
    if (!context.ok) throw new Error(context.code);
    const { plan } = context.value.context as { plan: PlannedQuestion[] };
    const saved = await tasks.saveResult(agent, task.id, {
      questions: plan.map(({ position, marks, estimatedMinutes, formats }) => ({
        position, marks, estimatedMinutes, text: `Assessment question ${position}`,
        ...(formats.includes('SHORT')
          ? { type: 'SHORT', rubric: [{ criterion: 'Explains the approach', marks }] }
          : { type: 'MCQ', options: ['A', 'B', 'C', 'D'], correctIndex: 0 }),
      })),
    });
    expect(saved.ok).toBe(true);
  }

  /** Plays the Claude agent for one task: claims it, reads the context, builds a result from it and saves it. Returns the save outcome. */
  async function agentSaves(kind: 'ASSESSMENT_GRADING' | 'COURSE_SUGGESTIONS', versionId: string, build: (context: unknown) => unknown) {
    const tasks = app.get(AiTaskService);
    const agent = { workspaceId: workspaceId!, pmId };
    const task = await prisma.aiTask.findFirstOrThrow({
      where: { workspaceId, kind, targetId: versionId, status: { in: ['QUEUED', 'CLAIMED'] } },
    });
    if (task.status === 'QUEUED') expect((await tasks.claim(agent, task.id)).ok).toBe(true);
    const context = await tasks.readContext(agent, task.id);
    if (!context.ok) throw new Error(context.code);
    const saved = await tasks.saveResult(agent, task.id, build(context.value.context));
    return saved.ok ? { ok: true as const } : { ok: false as const, code: saved.code };
  }

  const call = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, token: string) =>
    request(app.getHttpServer())[method](`/assessment${path}`).set('Authorization', `Bearer ${token}`);

  it('returns an empty 200 before the trainee submits an intake', async () => {
    const response = await call('get', '/current', trainee).expect(200);
    expect(response.text).toBe('');
  });

  it('rejects the wrong role on every intake route', async () => {
    expect((await call('get', '/notifications', trainee).expect(200)).body).toEqual([]);
    await call('get', '/intakes/missing', trainee).expect(403);
    await call('patch', '/intakes/missing/configuration', trainee).send(configuration).expect(403);
    await call('get', '/current', pm).expect(403);
    await call('get', '/intake/form', pm).expect(403);
    await call('post', '/intake/questions', pm).send({}).expect(403);
    await call('post', '/intake', pm).send(form).expect(403);
  });

  it('reuses the initial intake for identical JSON and notifies the PM only once', async () => {
    const first = await call('post', '/intake', trainee).send(form).expect(200);
    const repeated = await call('post', '/intake', trainee).send(form).expect(200);
    expect(first.body).toMatchObject({ version: 1, status: 'PENDING_CONFIGURATION' });
    expect(repeated.body).toEqual(first.body);
    await call('post', '/intake', trainee).send({ ...form, q3: ['Frontend'] }).expect(409);
    const inbox = await call('get', '/notifications', pm).expect(200);
    expect(inbox.body).toEqual([expect.objectContaining({
      title: 'About you submitted', link: `/pm/assessment/intakes/${first.body.id}`,
    })]);
    const peerInbox = await call('get', '/notifications', peerPm).expect(200);
    expect(peerInbox.body).toEqual([expect.objectContaining({
      title: 'About you submitted', link: `/pm/assessment/intakes/${first.body.id}`,
    })]);
    expect((await call('get', '/notifications', otherPm).expect(200)).body).toEqual([]);
  });

  it('lets any PM of the workspace configure a saved intake once, and no PM of another workspace', async () => {
    const intake = await call('post', '/intake', trainee).send(form).expect(200);
    const path = `/intakes/${intake.body.id}`;
    await call('get', path, otherPm).expect(404);
    await call('patch', `${path}/configuration`, otherPm).send(configuration).expect(404);
    expect((await call('get', path, peerPm).expect(200)).body.id).toBe(intake.body.id);
    const read = await call('get', path, pm).expect(200);
    expect(read.body.intake).toMatchObject(form);
    const configured = await call('patch', `${path}/configuration`, pm).send(configuration).expect(200);
    expect(configured.body).toMatchObject({ ...configuration, status: 'READY_TO_START' });
    expect(await prisma.aiTask.findMany({
      where: { workspaceId }, select: { kind: true, targetId: true, status: true },
    })).toEqual([{ kind: 'QUESTION_SET', targetId: intake.body.id, status: 'QUEUED' }]);
    expect((await call('post', `${path}/question-set`, trainee).expect(200)).body).toEqual({ status: 'PREPARING' });
    await call('patch', `${path}/configuration`, pm).send(configuration).expect(409);
    expect(await prisma.aiTask.count({ where: { workspaceId } })).toBe(1);
  });

  it('rejects an archived trainee before intake submission', async () => {
    await call('post', '/intake', archived).send(form).expect(401);
  });

  it('returns 403 when the resource is outside the assessment allowlist', async () => {
    // Every current PostgreSQL enum value is allowed. Simulate an expanded
    // enum at the eligibility lookup while retaining real session validation.
    const user = await prisma.user.findUniqueOrThrow({ where: { userId } });
    const lookup = vi.spyOn(prisma.user, 'findFirst').mockResolvedValueOnce({
      ...user, resource: 'FUTURE_RESOURCE' as UserResource,
    });
    try {
      await call('get', '/current', trainee).expect(403);
    } finally {
      lookup.mockRestore();
    }
  });

  it('refuses to configure a version with no intake JSON', async () => {
    const legacy = await prisma.expertiseVersion.create({
      data: {
        workspaceId: workspaceId!, userId, version: 2, joiningRole: 'Backend',
        experience: '', confidence: '', improvements: [], goals: '',
        status: 'PENDING_CONFIGURATION',
      },
    });
    await call('patch', `/intakes/${legacy.id}/configuration`, pm).send(configuration).expect(404);
    await prisma.expertiseVersion.delete({ where: { id: legacy.id } });
  });

  it('limits repeated question generation by the authenticated trainee', async () => {
    for (let index = 0; index < 5; index++) {
      await call('post', '/intake/questions', trainee).send(form).expect(200);
    }
    await call('post', '/intake/questions', trainee).send(form).expect(429);
  });

  it('authorizes Step 2 routes and withholds questions until a running timer exists', async () => {
    const pending = await call('post', '/intake', otherTrainee).send(form).expect(200);
    await call('post', `/intakes/${pending.body.id}/question-set`, otherTrainee).expect(409);

    const ready = await call('post', '/intake', trainee).send(form).expect(200);
    const path = `/intakes/${ready.body.id}`;
    await prisma.skill.createMany({ data: ['SQL', 'JavaScript'].map(name => ({ workspaceId: workspaceId!, name })) });
    for (const [method, route] of [
      ['get', '/question-set'], ['post', '/question-set'], ['post', '/start'], ['get', '/timer'],
    ] as const) {
      await call(method, path + route, pm).expect(403);
      await call(method, path + route, otherTrainee).expect(404);
      await call(method, path + route, archived).expect(401);
    }
    await call('post', path + '/start', trainee).expect(409);
    await call('post', path + '/submit', trainee).expect(409);
    await call('get', path + '/timer', trainee).expect(409);

    const model = vi.mocked(openRouterJson);
    model.mockReset();
    await prisma.expertiseVersion.update({
      where: { id: ready.body.id }, data: { ...configuration, status: 'READY_TO_START' },
    });
    expect((await call('post', path + '/question-set', trainee).expect(200)).body).toEqual({ status: 'PREPARING' });
    const saved = await prisma.expertiseVersion.findUniqueOrThrow({
      where: { id: ready.body.id },
      select: { questionsGeneratedAt: true, _count: { select: { allocatedQuestions: true } } },
    });
    expect(saved).toEqual({ questionsGeneratedAt: null, _count: { allocatedQuestions: 0 } });
    expect(await prisma.question.count({ where: { workspaceId } })).toBe(0);
    const [firstPoll, secondPoll] = await Promise.all([
      call('post', path + '/question-set', trainee).expect(200),
      call('post', path + '/question-set', trainee).expect(200),
    ]);
    expect([firstPoll.body, secondPoll.body]).toEqual([{ status: 'PREPARING' }, { status: 'PREPARING' }]);
    expect(await prisma.aiTask.count({ where: { workspaceId, targetId: ready.body.id } })).toBe(1);
    await writeQuestionSet(ready.body.id);
    const generated = await call('post', path + '/question-set', trainee).expect(200);
    expect(generated.body).toEqual({ status: 'READY', questionCount: expect.any(Number) });
    expect(generated.body.questionCount).toBeGreaterThan(0);
    const repeated = await call('post', path + '/question-set', trainee).expect(200);
    expect(repeated.body).toEqual(generated.body);
    expect(model).not.toHaveBeenCalled();
    await call('get', path + '/question-set', trainee).expect(409);

    const started = await call('post', path + '/start', trainee).expect(200);
    const restarted = await call('post', path + '/start', trainee).expect(200);
    expect(restarted.body.startedAt).toBe(started.body.startedAt);
    const timer = await call('get', path + '/timer', trainee).expect(200);
    expect(timer.body.startedAt).toBe(started.body.startedAt);
    expect(timer.body.remainingMs).toBeGreaterThan(0);
    const questions = await call('get', path + '/question-set', trainee).expect(200);
    await call('get', path + '/submitted-answers', pm).expect(409);
    const submittedAttemptsPath = `/users/${encodeURIComponent(userId)}/submitted-attempts`;
    expect((await call('get', submittedAttemptsPath, pm).expect(200)).body).toEqual([]);
    await call('get', submittedAttemptsPath, otherPm).expect(404);
    await call('get', submittedAttemptsPath, trainee).expect(403);
    expect(questions.body.questions).toHaveLength(generated.body.questionCount);
    expect(questions.text).not.toMatch(/"(?:isCorrect|correctIndex|rubric)"/);
    const selected = questions.body.questions[0].question;
    const written = questions.body.questions.find(
      (item: { question: { type: string } }) => item.question.type === 'SHORT',
    ).question;
    const option = selected.questionOptions[0].id;
    const answerPath = `${path}/answers/${selected.id}`;
    const writtenPath = `${path}/answers/${written.id}`;
    const otherOption = questions.body.questions.find(
      (item: { question: { id: string; type: string } }) =>
        item.question.id !== selected.id && item.question.type === 'MCQ',
    ).question.questionOptions[0].id;
    await call('put', answerPath, trainee).send({ selectedOptionId: otherOption }).expect(400);
    await call('put', answerPath, trainee).send({ text: 'Not an option' }).expect(400);
    await call('put', writtenPath, trainee).send({ text: '   ' }).expect(400);
    await call('put', writtenPath, trainee).send({ text: 'a'.repeat(20_001) }).expect(400);
    for (const [method, route] of [
      ['get', '/answers'], ['put', `/answers/${selected.id}`],
      ['delete', `/answers/${selected.id}`], ['post', '/submit'], ['post', '/proctoring'],
    ] as const) {
      await call(method, path + route, pm).expect(403);
      await call(method, path + route, archived).expect(401);
    }
    await call('put', answerPath, otherTrainee).send({ selectedOptionId: option }).expect(404);
    await call('put', answerPath, trainee).send({ selectedOptionId: option }).expect(200);
    await call('put', writtenPath, trainee).send({ text: 'A written answer.' }).expect(200);
    const wrong = questions.body.questions.find(
      (item: { question: { id: string; type: string } }) =>
        item.question.id !== selected.id && item.question.type === 'MCQ',
    ).question;
    await call('put', `${path}/answers/${wrong.id}`, trainee)
      .send({ selectedOptionId: wrong.questionOptions[1].id }).expect(200);
    const resumed = await call('get', path + '/answers', trainee).expect(200);
    expect(resumed.body.answers).toEqual(expect.arrayContaining([
      { questionId: selected.id, answer: { selectedOptionId: option, text: null } },
      { questionId: written.id, answer: { selectedOptionId: null, text: 'A written answer.' } },
    ]));
    await call('delete', writtenPath, trainee).expect(200);
    const cleared = await call('get', path + '/answers', trainee).expect(200);
    expect(cleared.body.answers).toContainEqual({ questionId: written.id, answer: null });
    await call('put', writtenPath, trainee).send({ text: 'A written answer.' }).expect(200);

    const event = { eventId: 'away-once', rule: 'AWAY' };
    await call('post', path + '/proctoring', trainee).send({
      eventId: 'paste-mcq', rule: 'ANSWER_PASTE', questionId: selected.id,
    }).expect(400);
    await call('post', path + '/proctoring', trainee).send(event).expect(200);
    await call('post', path + '/proctoring', trainee).send(event).expect(200);
    await call('get', path + '/proctoring', otherPm).expect(404);
    const proctoring = await call('get', path + '/proctoring', pm).expect(200);
    expect(proctoring.body.counts.AWAY).toBe(1);
    await prisma.proctoringViolation.createMany({
      data: Array.from({ length: 199 }, (_, index) => ({
        workspaceId: workspaceId!, expertiseVersionId: ready.body.id,
        eventId: `cap-${index}`, rule: 'AWAY' as const, occurredAt: new Date(),
      })),
    });
    const capped = await call('post', path + '/proctoring', trainee)
      .send({ eventId: 'over-cap', rule: 'AWAY' }).expect(200);
    expect(capped.body.counts.AWAY).toBe(200);
    await prisma.expertiseVersion.update({
      where: { id: ready.body.id }, data: { startedAt: new Date(Date.now() - 60 * 60_000) },
    });
    await call('get', path + '/question-set', trainee).expect(409);
    await call('put', answerPath, trainee).send({ selectedOptionId: option }).expect(409);
    const submitted = await call('post', path + '/submit', trainee).expect(200);
    expect(submitted.body).toMatchObject({ status: 'SUBMITTED', endReason: 'TIME_UP' });
    const repeatedSubmit = await call('post', path + '/submit', trainee).expect(200);
    expect(repeatedSubmit.body).toEqual(submitted.body);
    const answerRows = await prisma.expertiseAnswer.findMany({
      where: { expertiseVersionId: ready.body.id },
      select: { questionId: true, selectedOptionId: true, skipped: true },
    });
    expect(answerRows).toHaveLength(generated.body.questionCount);
    expect(answerRows).toContainEqual({ questionId: selected.id, selectedOptionId: option, skipped: false });
    expect(answerRows).toContainEqual({ questionId: written.id, selectedOptionId: null, skipped: false });
    expect(answerRows.some(({ skipped }) => skipped)).toBe(true);

    await call('get', path + '/grade', trainee).expect(409);
    await call('get', path + '/skill-analysis', pm).expect(409);
    await call('get', path + '/skill-results', otherPm).expect(404);
    await call('post', path + '/grade', otherPm).expect(404);
    await call('post', path + '/grade', otherTrainee).expect(404);
    // The written answer queued exactly one grading task when the version was handed in; asking again never adds another.
    const gradingTasks = () => prisma.aiTask.count({ where: { workspaceId, kind: 'ASSESSMENT_GRADING', targetId: ready.body.id, status: 'QUEUED' } });
    expect(await gradingTasks()).toBe(1);
    for (const [token, route] of [[trainee, '/grade'], [pm, '/grade'], [pm, '/skill-analysis'], [pm, '/recommendations']] as const) {
      expect((await call('post', path + route, token).expect(200)).body).toEqual({ status: 'PREPARING' });
    }
    expect(await gradingTasks()).toBe(1);
    expect(await prisma.aiTask.count({ where: { workspaceId, kind: 'COURSE_SUGGESTIONS', targetId: ready.body.id } })).toBe(0);

    // Invalid grades are refused and nothing is stored.
    const refused = await agentSaves('ASSESSMENT_GRADING', ready.body.id, () => ({ questions: [] }));
    expect(refused).toMatchObject({ ok: false, code: 'validation_failed' });
    const untouched = await prisma.expertiseVersion.findUniqueOrThrow({
      where: { id: ready.body.id },
      select: { marksObtained: true, analysis: true, expertiseAnswers: { select: { marksAwarded: true } } },
    });
    expect(untouched.marksObtained).toBeNull();
    expect(untouched.analysis).toBeNull();
    expect(untouched.expertiseAnswers.every(row => row.marksAwarded === null)).toBe(true);

    const marks = questions.body.questions
      .filter((item: { question: { id: string } }) => [selected.id, written.id].includes(item.question.id))
      .reduce((sum: number, item: { marks: number }) => sum + item.marks, 0);
    const graded = await agentSaves('ASSESSMENT_GRADING', ready.body.id, (context) => ({
      questions: (context as { questions: { position: number; rubric: { marks: number }[] }[] }).questions.map(({ position, rubric }) => ({
        position, grades: rubric.map(({ marks: max }, criterionIndex) => ({ criterionIndex, marks: max, reason: 'Meets criterion.' })),
      })),
    }));
    expect(graded).toMatchObject({ ok: true });
    const grade = await call('post', path + '/grade', trainee).expect(200);
    expect(grade.body.status).toBe('READY');
    expect((await call('post', path + '/grade', pm).expect(200)).body).toEqual(grade.body);
    const byQuestion = new Map(grade.body.data.questions.map(
      (row: { questionId: string; marks: number; marksAwarded: number }) => [row.questionId, row] as const,
    ));
    expect(byQuestion.get(wrong.id)).toEqual(expect.objectContaining({ marksAwarded: 0 }));
    const full = byQuestion.get(selected.id) as { marks: number; marksAwarded: number };
    expect(full.marksAwarded).toBe(full.marks);
    expect(grade.body.data).toMatchObject({ marksObtained: marks, totalMarks: configuration.totalMarks });
    expect((await call('get', path + '/grade', trainee).expect(200)).body).toEqual(grade.body.data);
    await call('get', path + '/submitted-answers', otherPm).expect(404);
    await call('get', path + '/submitted-answers', otherTrainee).expect(404);
    const review = await call('get', path + '/submitted-answers', pm).expect(200);
    expect((await call('get', submittedAttemptsPath, pm).expect(200)).body)
      .toEqual([{ id: ready.body.id, version: 1 }]);
    expect(review.body.questions).toHaveLength(questions.body.questions.length);
    expect(review.body.questions).toEqual(expect.arrayContaining([
      expect.objectContaining({ questionId: selected.id, question: selected.text, submittedAnswer: selected.questionOptions[0].text, outcome: "correct" }),
      expect.objectContaining({ questionId: written.id, submittedAnswer: 'A written answer.', skipped: false, marksAwarded: expect.any(Number) }),
      expect.objectContaining({ questionId: wrong.id, outcome: 'incorrect', correctAnswer: wrong.questionOptions[0].text }),
    ]));
    expect(review.text).not.toMatch(/"(?:isCorrect|correctIndex|rubric|questionOptions)"/);
    const skills = await call('get', path + '/skill-results', pm).expect(200);
    expect(skills.body.skills).toContainEqual(expect.objectContaining({ name: 'SQL', percentage: expect.any(Number) }));

    // The analysis was written by the server rule when grading was saved.
    const analysis = await call('post', path + '/skill-analysis', pm).expect(200);
    expect(analysis.body.status).toBe('READY');
    expect(analysis.body.data.analysis).toMatchObject({ marksObtained: marks, totalMarks: configuration.totalMarks });
    expect((await call('get', path + '/skill-analysis', trainee).expect(200)).body).toEqual(analysis.body.data);
    expect((await call('post', path + '/skill-analysis', pm).expect(200)).body).toEqual(analysis.body);
    expect(model).not.toHaveBeenCalled();

    const recommendationsPath = path + '/recommendations';
    await call('get', recommendationsPath, trainee).expect(409);
    await call('get', recommendationsPath, otherPm).expect(404);
    await call('post', recommendationsPath, otherTrainee).expect(404);
    expect(await prisma.aiTask.count({ where: { workspaceId, kind: 'COURSE_SUGGESTIONS', targetId: ready.body.id, status: 'QUEUED' } })).toBe(1);
    expect((await call('post', recommendationsPath, pm).expect(200)).body).toEqual({ status: 'PREPARING' });
    const refusedSuggestions = await agentSaves('COURSE_SUGGESTIONS', ready.body.id, () => ({ invalid: true }));
    expect(refusedSuggestions).toMatchObject({ ok: false, code: 'validation_failed' });
    expect(await prisma.recommendation.count({ where: { expertiseVersionId: ready.body.id } })).toBe(0);
    expect(await prisma.expertiseVersion.findUniqueOrThrow({
      where: { id: ready.body.id }, select: { recommendationsGeneratedAt: true },
    })).toEqual({ recommendationsGeneratedAt: null });

    const course = await prisma.course.create({ data: {
      workspaceId: workspaceId!, title: 'SQL Practice', slug: 'sql-practice',
      description: 'Practise SQL fundamentals.', targetSkills: ['SQL'], isApproved: true,
    } });
    const suggested = await agentSaves('COURSE_SUGGESTIONS', ready.body.id, (context) => ({
      recommendations: (context as { skills: { reference: number; skill: string }[] }).skills.map(({ reference, skill }) => ({
        skillReference: reference, title: `${skill} Practice`, reason: `Practise ${skill} with examples.`,
      })),
    }));
    expect(suggested).toMatchObject({ ok: true });
    const suggestions = await call('post', recommendationsPath, pm).expect(200);
    expect(suggestions.body.status).toBe('READY');
    expect(suggestions.body.data.recommendations).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: 'SQL Practice', courseId: course.id, skill: 'SQL' }),
    ]));
    expect((await call('get', recommendationsPath, trainee).expect(200)).body).toEqual(suggestions.body.data);
    expect((await call('post', recommendationsPath, trainee).expect(200)).body).toEqual(suggestions.body);
    expect(model).not.toHaveBeenCalled();
    const readyNotices = await prisma.notification.findMany({
      where: { workspaceId, message: `Skill Assessment results for ${userId} are ready.` },
      select: { userId: true, pmId: true, link: true },
    });
    expect(readyNotices).toEqual(expect.arrayContaining([
      { userId, pmId: null, link: '/trainee/skill-analysis' },
      { userId: null, pmId, link: '/pm/assessment' },
      { userId: null, pmId: peerPmId, link: '/pm/assessment' },
    ]));
    expect(readyNotices).toHaveLength(3);

    await call('post', path + '/retake', pm).expect(403);
    await call('post', path + '/retake', otherTrainee).expect(404);
    const [requestOne, requestTwo] = await Promise.all([
      call('post', path + '/retake', trainee).expect(200),
      call('post', path + '/retake', trainee).expect(200),
    ]);
    expect(requestOne.body.status).toBe('PENDING');
    expect(requestTwo.body).toEqual(requestOne.body);
    expect((await call('get', '/notifications', pm).expect(200)).body)
      .toContainEqual(expect.objectContaining({ id: requestOne.body.id, awaitsDecision: true }));
    expect((await call('get', '/notifications', trainee).expect(200)).body)
      .toContainEqual(expect.objectContaining({ title: 'Retake request sent' }));
    const requestPath = `/retakes/${requestOne.body.id}`;
    await call('patch', requestPath, trainee).send({ approve: false }).expect(403);
    await call('patch', requestPath, otherPm).send({ approve: false }).expect(404);
    expect((await call('get', '/retakes', otherPm).expect(200)).body).toEqual([]);
    expect((await call('get', '/retakes', pm).expect(200)).body).toEqual([
      expect.objectContaining(requestOne.body),
    ]);
    const rejected = await call('patch', requestPath, pm).send({ approve: false }).expect(200);
    expect(rejected.body).toMatchObject({ status: 'REJECTED', expertiseVersion: null });
    const next = await call('post', path + '/retake', trainee).expect(200);
    expect(next.body.id).not.toBe(requestOne.body.id);
    const nextPath = `/retakes/${next.body.id}`;
    const newConfiguration = { durationMin: 5, totalMarks: 12 };
    const approved = await call('patch', nextPath, pm).send({ approve: true }).expect(200);
    expect(approved.body).toMatchObject({ status: 'USED', expertiseVersion: { id: expect.any(String) } });
    const repeatedDecision = await call('patch', nextPath, pm).send({ approve: true }).expect(200);
    expect(repeatedDecision.body).toEqual(approved.body);
    const retakeId = approved.body.expertiseVersion.id;
    expect((await call('get', '/current', trainee).expect(200)).body).toMatchObject({
      id: retakeId, version: 2, status: 'PENDING_CONFIGURATION', startedAt: null, intake: null, durationMin: null, totalMarks: null,
    });
    await call('patch', `/intakes/${retakeId}/configuration`, pm).send(configuration).expect(409);
    await prisma.expertiseVersion.update({
      where: { id: retakeId },
      data: { status: 'READY_TO_START', intake: form, ...newConfiguration },
    });
    const legacyStart = await call('post', `/intakes/${retakeId}/start`, trainee).expect(409);
    expect(legacyStart.body.message).toBe('Submit About you before starting the retake.');
    await call('post', `/intakes/${retakeId}/question-set`, trainee).expect(409);
    const intakePath = `/intakes/${retakeId}/retake-intake`;
    await call('put', intakePath, otherTrainee).send(form).expect(404);
    const savedRetakeIntake = await call('put', intakePath, trainee).send(form).expect(200);
    expect(savedRetakeIntake.body.status).toBe('PENDING_CONFIGURATION');
    await call('put', intakePath, trainee).send(form).expect(200);
    const notices = await call('get', '/notifications', pm).expect(200);
    expect(notices.body.filter((notice: { link: string }) => notice.link === `/pm/assessment/intakes/${retakeId}`))
      .toEqual([expect.objectContaining({ title: 'Retake About you submitted' })]);
    await call('post', `/intakes/${retakeId}/question-set`, trainee).expect(409);
    model.mockReset();
    const configured = await call('patch', `/intakes/${retakeId}/configuration`, pm).send(newConfiguration).expect(200);
    expect(configured.body).toMatchObject({ status: 'READY_TO_START', ...newConfiguration });
    expect(await prisma.aiTask.count({ where: { workspaceId, targetId: retakeId, status: 'QUEUED' } })).toBe(1);
    expect((await call('post', `/intakes/${retakeId}/question-set`, trainee).expect(200)).body).toEqual({ status: 'PREPARING' });
    await call('post', `/intakes/${retakeId}/start`, trainee).expect(409);
    await writeQuestionSet(retakeId);
    const retakeAttempt = await prisma.expertiseVersion.findUniqueOrThrow({ where: { id: retakeId } });
    expect(retakeAttempt.questionsGeneratedAt).not.toBeNull();
    expect(retakeAttempt.startedAt).toBeNull();
    await call('post', `/intakes/${retakeId}/start`, trainee).expect(200);
    expect(model).not.toHaveBeenCalled();
    await call('post', `/intakes/${retakeId}/retake`, trainee).expect(409);
    for (const actor of [trainee, pm]) {
      expect((await call('get', `/intakes/${retakeId}/latest-result`, actor).expect(200)).body)
        .toEqual({ id: ready.body.id, version: 1 });
    }
  });

  async function seedAttempts(
    inputs: { status: 'IN_PROGRESS' | 'READY_TO_START' | 'SUBMITTED'; startedAt: Date | null }[],
  ) {
    const attempts = inputs.map((input, index) => ({
      ...input, id: randomUUID(), workspaceId: workspaceId!, userId, version: 1000 + index,
      durationMin: 15, totalMarks: 1, questionsGeneratedAt: new Date(),
      joiningRole: 'Backend', experience: '', confidence: '', improvements: [], goals: '',
    }));
    const questions = attempts.map(() => ({
      id: randomUUID(), workspaceId: workspaceId!, text: 'Worker test question', type: 'SHORT' as const,
    }));
    await prisma.$transaction([
      prisma.expertiseVersion.createMany({ data: attempts }),
      prisma.question.createMany({ data: questions }),
      prisma.expertiseQuestion.createMany({ data: attempts.map(({ id }, index) => ({
        expertiseVersionId: id, questionId: questions[index].id, position: 1,
        category: 'THEORY', topic: 'SQL', marks: 1, estimatedMinutes: 1,
      })) }),
    ]);
    return attempts;
  }

  it('submits an exam before the deadline and only sweeps expired attempts across pages', async () => {
    const now = new Date();
    const expired = new Date(now.getTime() - 60 * 60_000);
    // Started more than a minute ago so this also exercises the worker's deadline check.
    const running = new Date(now.getTime() - 2 * 60_000);
    const attempts = await seedAttempts([
      { status: 'IN_PROGRESS', startedAt: running },
      { status: 'IN_PROGRESS', startedAt: running },
      { status: 'READY_TO_START', startedAt: null },
      { status: 'SUBMITTED', startedAt: expired },
      ...Array.from({ length: 101 }, () => ({ status: 'IN_PROGRESS' as const, startedAt: expired })),
    ]);
    const [onTime, ...rest] = attempts;
    const response = await call('post', `/intakes/${onTime.id}/submit`, trainee).expect(200);
    expect(response.body).toMatchObject({ status: 'SUBMITTED', endReason: 'SUBMITTED' });

    const untouchedIds = rest.slice(0, 3).map(({ id }) => id);
    const untouched = () => prisma.expertiseVersion.findMany({
      where: { id: { in: untouchedIds } }, orderBy: { id: 'asc' },
    });
    const before = await untouched();
    const worker = new ExpertiseSubmissionJob(prisma, new ExpertiseSubmissionService(prisma, app.get(ExpertiseResultsPipeline)));
    expect(await worker.sweep(now)).toBe(101);
    expect(await worker.sweep(now)).toBe(0);
    expect(await untouched()).toEqual(before);
    const expiredIds = rest.slice(3).map(({ id }) => id);
    expect(await prisma.expertiseVersion.count({
      where: { id: { in: expiredIds }, status: 'SUBMITTED', endReason: 'TIME_UP', submittedAt: { not: null } },
    })).toBe(101);
    expect(await prisma.expertiseAnswer.count({
      where: { expertiseVersionId: { in: expiredIds }, skipped: true },
    })).toBe(101);
    // Nothing written to mark: every time-up submit was graded in its own transaction, with no grading task.
    expect(await prisma.expertiseVersion.count({
      where: { id: { in: expiredIds }, marksObtained: { not: null } },
    })).toBe(101);
    expect(await prisma.aiTask.count({
      where: { workspaceId, kind: 'ASSESSMENT_GRADING', targetId: { in: expiredIds } },
    })).toBe(0);
    const sql = await prisma.skill.findFirstOrThrow({ where: { workspaceId, name: 'SQL' } });
    const bands = [
      { marks: 80, skipped: false, status: 'STRONG' },
      { marks: 60, skipped: false, status: 'DEVELOPING' },
      { marks: 79.99, skipped: false, status: 'DEVELOPING' },
      { marks: 0, skipped: true, status: 'NOT_ASSESSED' },
    ];
    for (const [index, { marks, skipped, status }] of bands.entries()) {
      const id = expiredIds[index];
      const allocation = await prisma.expertiseQuestion.findFirstOrThrow({ where: { expertiseVersionId: id } });
      await prisma.$transaction([
        prisma.question.update({ where: { id: allocation.questionId }, data: { skillId: sql.id } }),
        prisma.expertiseQuestion.updateMany({ where: { expertiseVersionId: id }, data: { marks: 100 } }),
        prisma.expertiseAnswer.updateMany({ where: { expertiseVersionId: id }, data: { marksAwarded: marks, skipped } }),
        prisma.expertiseVersion.update({ where: { id }, data: { totalMarks: 100, marksObtained: marks } }),
      ]);
      const result = await call('get', `/intakes/${id}/skill-results`, pm).expect(200);
      expect(result.body.skills).toContainEqual(expect.objectContaining({ name: 'SQL', percentage: marks, status }));
    }
  }, 30_000);

  it('limits repeated question-set checks per trainee', async () => {
    const intake = await call('post', '/intake', otherTrainee).send(form).expect(200);
    const path = `/intakes/${intake.body.id}`;
    await prisma.expertiseVersion.update({
      where: { id: intake.body.id },
      data: { ...configuration, status: 'READY_TO_START' },
    });
    for (let index = 0; index < 5; index++) {
      expect((await call('post', path + '/question-set', otherTrainee).expect(200)).body).toEqual({ status: 'PREPARING' });
    }
    await call('post', path + '/question-set', otherTrainee).expect(429);
    expect(await prisma.aiTask.count({ where: { workspaceId, targetId: intake.body.id } })).toBe(1);
  });
});
