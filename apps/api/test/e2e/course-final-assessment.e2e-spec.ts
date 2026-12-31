/**
 * The final assessment of a course, against REAL PostgreSQL and a real MCP client over HTTP: the last lesson queues the agent's task
 * (or creates the assessment when the set exists), the agent writes the set, the waiting learners get theirs, a learner who finished
 * earlier gets one on the next roadmap read, there is one per learner and course, the trainee takes it on the Progress Check pages,
 * the PROGRESS_REPORT task grades it, and the PM and the trainee see the score.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AiAssessmentModule } from '../../src/modules/ai-assessment/ai-assessment.module.js';
import { CourseModule } from '../../src/modules/course/course.module.js';
import { validAssessmentResult } from '../support/modules/course/course-assessment.fixture.js';
import { SupabaseStorageService } from '../../src/modules/course/supabase-storage.service.js';
import { LearningModule } from '../../src/modules/learning/learning.module.js';
import { McpModule } from '../../src/modules/mcp/mcp.module.js';
import { McpTokensService } from '../../src/modules/mcp-tokens/mcp-tokens.service.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('Course final assessment e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

type ToolResult = { isError?: boolean; content: { text: string }[] };

describe.skipIf(!url)('course final assessment against PostgreSQL', () => {
  const run = randomUUID();
  const pmA = `PM-A-${run}`;
  const pmB = `PM-B-${run}`;
  const learners = ['U1', 'U2', 'U3', 'U4', 'U5'].map((n) => `${n}-${run}`);
  const [u1, u2, u3, u4, u5] = learners as [string, string, string, string, string];
  const NAME = 'Rina Zebrowski';
  const MODULES = ['Git basics', 'Branching'];
  let wsA: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let client: Client;
  let tokens: Record<string, string>;
  let courseId: string;
  const lessons: string[] = [];
  const seen: string[] = [];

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
    wsA = (await prisma.workspace.create({ data: { name: 'Course FA A', slug: `cfa-a-${run}` } })).id;
    await prisma.pm.createMany({ data: [pmA, pmB].map((id) => ({ pmId: id, workspaceId: wsA, name: id, email: `${id}@example.test` })) });
    for (const [i, id] of learners.entries()) {
      await prisma.user.create({
        data: {
          userId: id, workspaceId: wsA, pmId: pmA, name: i === 0 ? NAME : id, email: `${id}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
          attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
        },
      });
    }
    const jwt = new JwtService();
    const sign = async (owner: { userId: string } | { pmId: string }) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId: wsA, tokenHash: randomUUID(), device: 'course FA e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    tokens = { pm: await sign({ pmId: pmA }) };
    for (const id of learners) tokens[id] = await sign({ userId: id });

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, CourseModule, LearningModule, AiAssessmentModule, McpModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const storage = app.get(SupabaseStorageService);

    courseId = (await prisma.course.create({ data: { workspaceId: wsA, title: `Git for Beginners ${run.slice(0, 6)}`, slug: `git-${run.slice(0, 8)}`, description: 'd', targetSkills: [] } })).id;
    for (const [i, title] of MODULES.entries()) {
      const moduleId = (await prisma.courseModule.create({ data: { workspaceId: wsA, courseId, title, order: i + 1 } })).id;
      const lesson = await prisma.lessonContent.create({
        data: { workspaceId: wsA, moduleId, title: `${title} lesson`, order: 1, filePath: `${wsA}/${courseId}/${randomUUID()}.md`, references: [] },
      });
      await storage.uploadLessonMarkdown(lesson.filePath, `# ${lesson.title}\n\n## Theory\n- hidden\n\n## Summary\n- ${title} summary one\n- ${title} summary two\n`);
      lessons.push(lesson.id);
    }

    const mcpUrl = new URL(`http://localhost:${(app.getHttpServer().address() as AddressInfo).port}/mcp`);
    const agent = (await module.get(McpTokensService).create({ sub: pmA, sid: 's', workspaceId: wsA, role: 'PM' }, { name: 'e2e' })).token;
    client = new Client({ name: 'e2e', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${agent}` } } }));
  }, 30_000);

  afterAll(async () => {
    try {
      await client?.close().catch(() => undefined);
      if (wsA) {
        const where = { workspaceId: wsA };
        await prisma.aiTaskEvent.deleteMany({ where });
        await prisma.aiTask.deleteMany({ where });
        await prisma.mcpToken.deleteMany({ where });
        await prisma.finalAssessmentEvent.deleteMany({ where });
        await prisma.finalAssessment.deleteMany({ where });
        await prisma.completionEvent.deleteMany({ where });
        await prisma.lessonProgress.deleteMany({ where });
        await prisma.learnerTopicState.deleteMany({ where });
        await prisma.session.deleteMany({ where });
        await prisma.notification.deleteMany({ where });
        await prisma.courseAssignment.deleteMany({ where });
        await prisma.lessonContent.deleteMany({ where });
        await prisma.courseModule.deleteMany({ where });
        await prisma.course.deleteMany({ where });
        await prisma.xpReview.deleteMany({ where });
        await prisma.xpEvent.deleteMany({ where });
        await prisma.xpRule.deleteMany({ where });
        await prisma.user.deleteMany({ where });
        await prisma.pm.deleteMany({ where });
        await prisma.workspace.delete({ where: { id: wsA } });
        await rm(join(process.cwd(), '.local-storage', wsA), { recursive: true, force: true });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const http = (method: 'get' | 'post' | 'put', path: string, token: string) =>
    request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
  const complete = (user: string, lessonId: string) => http('post', `/learning/lessons/${lessonId}/complete`, tokens[user]!).send({});
  const roadmapOf = async (user: string) =>
    ((await http('get', `/learning/roadmap/${courseId}`, tokens[user]!).expect(200)).body as { finalAssessment: { state: string; assessmentId: string | null; score: number | null } }).finalAssessment;
  const assessmentsOf = (user: string) => prisma.finalAssessment.findMany({ where: { userId: user, courseId } });
  const tasks = () => prisma.aiTask.findMany({ where: { workspaceId: wsA, kind: 'COURSE_ASSESSMENT', targetId: courseId } });
  async function tool(name: string, args: Record<string, unknown> = {}) {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    seen.push(result.content[0]!.text);
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) as Record<string, any> };
  }
  // Assigning through the API needs the set, which these tests write later: the assignment row is made directly.
  const assign = (user: string) => prisma.courseAssignment.create({ data: { workspaceId: wsA, courseId, userId: user, assignedById: pmA } });

  it('is locked while a lesson is open, and the last lesson queues the agent task when the course has no set', async () => {
    await assign(u1);
    expect(await roadmapOf(u1)).toEqual({ state: 'LOCKED', assessmentId: null, score: null });
    await complete(u1, lessons[0]!).expect(201);
    expect(await assessmentsOf(u1)).toHaveLength(0);
    expect(await tasks()).toHaveLength(0);

    await complete(u1, lessons[1]!).expect(201);
    expect(await assessmentsOf(u1)).toHaveLength(0);
    expect(await tasks()).toEqual([expect.objectContaining({ status: 'QUEUED', kind: 'COURSE_ASSESSMENT', targetId: courseId })]);
    expect(await roadmapOf(u1)).toEqual({ state: 'PREPARING', assessmentId: null, score: null });

    // Reading again (and finishing the lesson again) never queues a second task.
    await roadmapOf(u1);
    await complete(u1, lessons[1]!).expect(201);
    expect(await tasks()).toHaveLength(1);
  });

  it('a learner who finished before this feature also waits, without a second task', async () => {
    await assign(u2);
    for (const lessonId of lessons) await prisma.lessonProgress.create({ data: { workspaceId: wsA, userId: u2, lessonId, completedAt: new Date() } });
    expect(await roadmapOf(u2)).toMatchObject({ state: 'PREPARING' });
    expect(await tasks()).toHaveLength(1);
    expect(await assessmentsOf(u2)).toHaveLength(0);
  });

  it('the agent writes the set through MCP: strict validation, no personal data, then the waiting learners get theirs', async () => {
    const [task] = await tasks();
    const listed = await tool('list_ai_tasks');
    expect((listed.data.tasks as { id: string; kind: string; summary: string }[]).find((t) => t.id === task!.id)).toMatchObject({ kind: 'COURSE_ASSESSMENT', summary: 'Course final assessment' });
    expect((await tool('claim_ai_task', { taskId: task!.id })).isError).toBe(false);
    const context = await tool('get_task_context', { taskId: task!.id });
    expect(context.isError).toBe(false);
    const body = context.data.context as { courseTitle: string; questionCounts: Record<string, number>; modules: { title: string; lessons: { title: string; summary: string[] }[] }[] };
    expect(body.questionCounts).toEqual({ MCQ: 6, THEORY: 3, CODE: 3, total: 12 });
    expect(body.modules).toEqual([
      { title: 'Git basics', lessons: [{ title: 'Git basics lesson', summary: ['Git basics summary one', 'Git basics summary two'] }] },
      { title: 'Branching', lessons: [{ title: 'Branching lesson', summary: ['Branching summary one', 'Branching summary two'] }] },
    ]);
    const everything = JSON.stringify(context.data);
    for (const secret of [NAME, 'Rina', ...learners, pmA, pmB, wsA, courseId, '.md']) expect(everything).not.toContain(secret);

    const wrong = validAssessmentResult(MODULES);
    wrong.questions[3]!.topic = 'Not a module';
    const rejected = await tool('save_task_result', { taskId: task!.id, result: wrong });
    expect(rejected).toMatchObject({ isError: true, data: { code: 'validation_failed' } });
    expect((await prisma.course.findUniqueOrThrow({ where: { id: courseId }, select: { finalAssessment: true } })).finalAssessment).toBeNull();
    expect(await prisma.finalAssessment.count({ where: { workspaceId: wsA } })).toBe(0);

    const saved = await tool('save_task_result', { taskId: task!.id, result: validAssessmentResult(MODULES) });
    expect(saved).toMatchObject({ isError: false, data: { status: 'DONE' } });
    const course = await prisma.course.findUniqueOrThrow({ where: { id: courseId }, select: { finalAssessment: true, finalAssessmentDurationMin: true } });
    expect(course.finalAssessmentDurationMin).toBe(48);
    expect(course.finalAssessment).toHaveLength(12);

    // Both waiting learners now have theirs (afterCommit), with the PM who assigned the course as creator.
    for (const user of [u1, u2]) {
      const rows = await assessmentsOf(user);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ period: 'COURSE', courseId, createdById: pmA, status: 'ASSIGNED', durationMin: 48 });
      expect(await prisma.notification.count({ where: { userId: user, title: 'Final assessment' } })).toBe(1);
    }
    expect(await prisma.notification.count({ where: { pmId: pmA, category: 'Final assessment', title: 'Final assessment ready' } })).toBe(2);
    expect(await prisma.notification.count({ where: { pmId: pmB, title: 'Final assessment ready' } })).toBe(2);
  });

  it('a second save of the set is refused', async () => {
    await prisma.aiTask.create({ data: { workspaceId: wsA, kind: 'COURSE_ASSESSMENT', targetId: courseId } });
    const [again] = await prisma.aiTask.findMany({ where: { workspaceId: wsA, kind: 'COURSE_ASSESSMENT', status: 'QUEUED' } });
    await tool('claim_ai_task', { taskId: again!.id });
    expect((await tool('get_task_context', { taskId: again!.id })).isError).toBe(true);
    await prisma.aiTask.update({ where: { id: again!.id }, data: { status: 'CANCELLED' } });
  });

  it('a learner who finished before the set existed gets theirs on the next roadmap read, once', async () => {
    await assign(u3);
    for (const lessonId of lessons) await prisma.lessonProgress.create({ data: { workspaceId: wsA, userId: u3, lessonId, completedAt: new Date() } });
    expect(await assessmentsOf(u3)).toHaveLength(0);
    const [first, second] = await Promise.all([roadmapOf(u3), roadmapOf(u3)]);
    expect(first.assessmentId ?? second.assessmentId).not.toBeNull();
    expect(await assessmentsOf(u3)).toHaveLength(1);
    expect(await roadmapOf(u3)).toMatchObject({ state: 'READY' });
    expect(await prisma.notification.count({ where: { userId: u3, title: 'Final assessment' } })).toBe(1);
    // The course page shows the same state to the learner.
    const page = (await http('get', `/courses/${courseId}`, tokens[u3]!).expect(200)).body as { finalAssessment: { state: string } };
    expect(page.finalAssessment.state).toBe('READY');
  });

  it('completing the last lesson creates it in the same request when the set exists, and concurrent completes create one', async () => {
    await assign(u4);
    await complete(u4, lessons[0]!).expect(201);
    expect(await assessmentsOf(u4)).toHaveLength(0);
    const results = await Promise.all([complete(u4, lessons[1]!), complete(u4, lessons[1]!), roadmapOf(u4).catch(() => null), complete(u4, lessons[1]!)]);
    expect(results.filter((r) => r && 'status' in r && r.status === 201)).toHaveLength(3);
    expect(await assessmentsOf(u4)).toHaveLength(1);
    expect(await prisma.notification.count({ where: { userId: u4, title: 'Final assessment' } })).toBe(1);
    expect(await prisma.notification.count({ where: { pmId: pmA, title: 'Final assessment ready', message: { contains: u4 } } })).toBe(1);
    expect(await tasks()).toHaveLength(2);
  });

  it('a learner who has not finished, or is not assigned, gets nothing', async () => {
    await assign(u5);
    await complete(u5, lessons[0]!).expect(201);
    expect(await roadmapOf(u5)).toMatchObject({ state: 'LOCKED' });
    expect(await assessmentsOf(u5)).toHaveLength(0);
    await http('get', `/me/final-assessments/${(await assessmentsOf(u1))[0]!.id}`, tokens[u5]!).expect(404);
  });

  it('the answers never reach a learner or a PM reading a course', async () => {
    for (const [path, token] of [
      [`/courses/${courseId}`, tokens[u1]!], [`/courses/${courseId}`, tokens.pm!], ['/courses', tokens.pm!],
      [`/learning/roadmap/${courseId}`, tokens[u1]!],
    ] as const) {
      const text = JSON.stringify((await http('get', path, token).expect(200)).body);
      expect(text).not.toContain('correctOption');
      expect(text).not.toContain('expectedPoints');
    }
  });

  it('the trainee takes it on the Progress Check pages, the agent drafts the grades, the PM confirms, and then the PM and the trainee see the score', async () => {
    const [mine] = (await http('get', '/me/final-assessments', tokens[u1]!).expect(200)).body as { id: string; period: string; courseId: string; courseTitle: string; status: string }[];
    expect(mine).toMatchObject({ period: 'COURSE', courseId, status: 'ASSIGNED' });
    expect(mine!.courseTitle).toContain('Git for Beginners');
    const id = mine!.id;
    const started = (await http('post', `/me/final-assessments/${id}/start`, tokens[u1]!).expect(201)).body as { questions: Record<string, unknown>[] };
    expect(started.questions).toHaveLength(12);
    expect(JSON.stringify(started)).not.toContain('correctOption');
    expect(JSON.stringify(started)).not.toContain('expectedPoints');

    // 6 MCQ: question n has correctOption (n-1)%4. Answer the first three right and the rest wrong.
    const answers = [
      ...[1, 2, 3, 4, 5, 6].map((n) => ({ questionId: n, answer: '', selectedOption: n <= 3 ? (n - 1) % 4 : n % 4, secondsTaken: 20 })),
      ...[7, 8, 9, 10, 11, 12].map((n) => ({ questionId: n, answer: `An answer to question ${n}.`, selectedOption: null, secondsTaken: 60 })),
    ];
    await http('put', `/me/final-assessments/${id}/answers`, tokens[u1]!).send({ answers }).expect(200);
    await http('post', `/me/final-assessments/${id}/submit`, tokens[u1]!).expect(201);
    expect(await roadmapOf(u1)).toEqual({ state: 'SUBMITTED', assessmentId: id, score: null });

    const handedIn = await prisma.notification.findMany({ where: { workspaceId: wsA, title: 'Progress Check handed in' } });
    expect(handedIn).toHaveLength(2);
    expect(handedIn[0]!.message).toContain('final assessment of Git for Beginners');

    const reportTask = await prisma.aiTask.findFirstOrThrow({ where: { workspaceId: wsA, kind: 'PROGRESS_REPORT', targetId: id } });
    expect((await tool('claim_ai_task', { taskId: reportTask.id })).isError).toBe(false);
    const context = await tool('get_task_context', { taskId: reportTask.id });
    expect(context.isError).toBe(false);
    const items = (context.data.context as { items: { questionId: number }[] }).items;
    expect(items.map((item) => item.questionId)).toEqual([7, 8, 9, 10, 11, 12]);
    const everything = JSON.stringify(context.data);
    for (const secret of [NAME, 'Rina', ...learners, pmA, wsA, courseId, id]) expect(everything).not.toContain(secret);

    const saved = await tool('save_task_result', {
      taskId: reportTask.id,
      result: {
        answers: items.map((item) => ({ questionId: item.questionId, score: 80, comment: 'Clear.' })),
        summary: 'Good.',
        gaps: [],
        lessonPlan: [],
        aiUse: { likelihood: 'LOW', signals: [] },
      },
    });
    expect(saved).toMatchObject({ isError: false, data: { status: 'DONE' } });
    const score = (saved.data as { score: number }).score;
    // 3 of 6 MCQ right, six written answers at 80: a plain share of the marks, never a pass or fail.
    expect(score).toBeGreaterThan(50);
    expect(score).toBeLessThan(100);

    // The agent's report is only a draft: nothing is shown until a PM confirms it.
    expect(await roadmapOf(u1)).toEqual({ state: 'SUBMITTED', assessmentId: id, score: null });
    const draft = (await http('get', `/pm/ai-assessment/assessments/${id}`, tokens.pm!).expect(200)).body as { reportState: string; score: number | null; report: { transcript: { questionId: number; type: string; score: number; comment: string }[] } };
    expect(draft).toMatchObject({ reportState: 'WAITING_FOR_REVIEW', score: null });
    const marks = draft.report.transcript.filter((t) => t.type !== 'MCQ').map((t) => ({ questionId: t.questionId, score: t.score, comment: t.comment }));
    await http('post', `/pm/ai-assessment/assessments/${id}/confirm`, tokens.pm!).send({ marks }).expect(201);
    expect(await roadmapOf(u1)).toEqual({ state: 'REPORTED', assessmentId: id, score });
    const list = (await http('get', '/pm/ai-assessment/assessments', tokens.pm!).expect(200)).body as { id: string; period: string; courseId: string; courseTitle: string; userName: string; score: number | null; verdict: string | null; reportState: string }[];
    const item = list.find((entry) => entry.id === id)!;
    expect(item).toMatchObject({ period: 'COURSE', courseId, userName: NAME, score, verdict: null, reportState: 'READY' });
    expect(item.courseTitle).toContain('Git for Beginners');
    const detail = (await http('get', `/pm/ai-assessment/assessments/${id}`, tokens.pm!).expect(200)).body as { report: { score: number }; verdict: string | null };
    expect(detail.report.score).toBe(score);
    expect(detail.verdict).toBeNull();
    expect(await prisma.notification.count({ where: { workspaceId: wsA, category: 'Final assessment', title: 'Final assessment ready for review' } })).toBeGreaterThan(0);
  });
  it('an open course final does not block a weekly Progress Check, but an open weekly one still does (409); the trainee list shows both', async () => {
    const [course] = await assessmentsOf(u3);
    expect(course).toMatchObject({ period: 'COURSE', status: 'ASSIGNED' });
    const body = {
      userId: u3,
      period: 'WEEKLY',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-07',
      assessmentDate: '2026-12-07',
      setup: course!.setup,
      questions: course!.questions,
    };
    const weekly = (await http('post', '/pm/ai-assessment/assessments', tokens.pm!).send(body).expect(201)).body as { id: string; period: string };
    expect(weekly.period).toBe('WEEKLY');
    await http('post', '/pm/ai-assessment/assessments', tokens.pm!).send(body).expect(409);

    const mine = (await http('get', '/me/final-assessments', tokens[u3]!).expect(200)).body as { id: string; period: string; courseTitle: string | null }[];
    expect(mine.map((m) => m.period).toSorted((a, b) => a.localeCompare(b))).toEqual(['COURSE', 'WEEKLY']);
    expect(mine.find((m) => m.period === 'COURSE')!.courseTitle).toContain('Git for Beginners');
    expect(mine.find((m) => m.period === 'WEEKLY')!.courseTitle).toBeNull();

    // Start, save and hand-in act on the assessment named by the id, not on "the open one".
    await http('post', `/me/final-assessments/${weekly.id}/start`, tokens[u3]!).expect(201);
    await http('put', `/me/final-assessments/${weekly.id}/answers`, tokens[u3]!).send({ answers: [{ questionId: 1, answer: '', selectedOption: 2, secondsTaken: 5 }] }).expect(200);
    await http('post', `/me/final-assessments/${weekly.id}/submit`, tokens[u3]!).expect(201);
    expect(await prisma.finalAssessment.findUniqueOrThrow({ where: { id: course!.id } })).toMatchObject({ status: 'ASSIGNED', startedAt: null, answers: [] });
    expect(await prisma.finalAssessment.findUniqueOrThrow({ where: { id: weekly.id } })).toMatchObject({ status: 'SUBMITTED' });
    expect(await roadmapOf(u3)).toMatchObject({ state: 'READY', assessmentId: course!.id });
  });
});
