/**
 * F8 end to end: a PM starts an AI course, a Claude agent writes the outline and every lesson through the MCP server (real MCP client
 * over HTTP), and the server builds the course. REAL PostgreSQL, lesson files on the local disk, no OpenRouter.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { validAssessmentResult } from '../support/modules/course/course-assessment.fixture.js';
import { CourseModule } from '../../src/modules/course/course.module.js';
import { McpModule } from '../../src/modules/mcp/mcp.module.js';
import { McpTokensService } from '../../src/modules/mcp-tokens/mcp-tokens.service.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('F8 MCP e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const lessonMarkdown = (title: string) =>
  [
    `# ${title}`,
    '## Overview',
    words(100),
    '## Theory',
    words(140),
    '## Why It Matters in Real Projects',
    words(100),
    '## Step-by-Step Guide',
    `### Step 1\n${words(120)}`,
    '## Practical Example',
    '```bash\ndocker run hello-world\n```',
    '## Summary',
    words(80),
  ].join('\n\n');

describe.skipIf(!url)('F8 AI course through MCP against PostgreSQL', () => {
  const run = randomUUID();
  const pmId = `PM-${run}`;
  const otherPmId = `PM-OTHER-${run}`;
  const userId = `BS-${run}`;
  const title = `Docker basics ${run.slice(0, 8)}`;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let pm: string;
  let otherPm: string;
  let trainee: string;
  let client: Client;

  beforeAll(async () => {
    const secret = randomBytes(48).toString('hex');
    const config = new ConfigService({
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: secret,
      JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000',
      MAIL_PROVIDER: 'console',
      AI_DEV_SMALL: 'true',
    });
    prisma = new PrismaService(config);
    workspaceId = (await prisma.workspace.create({ data: { name: 'F8 e2e', slug: `f8-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'F8 e2e other', slug: `f8-other-${run}` } })).id;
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
        data: { ...owner, workspaceId: ws, tokenHash: randomUUID(), device: 'F8 e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, otherPm, trainee] = await Promise.all([token({ pmId }, workspaceId), token({ pmId: otherPmId }, otherWorkspaceId), token({ userId }, workspaceId)]);

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, CourseModule, McpModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const mcpUrl = new URL(`http://localhost:${(app.getHttpServer().address() as AddressInfo).port}/mcp`);
    const agentToken = (await module.get(McpTokensService).create({ sub: pmId, sid: 's', workspaceId, role: 'PM' }, { name: 'e2e' })).token;
    client = new Client({ name: 'e2e', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${agentToken}` } } }));
  }, 30_000);

  afterAll(async () => {
    try {
      await client?.close().catch(() => undefined);
      for (const id of [workspaceId, otherWorkspaceId]) {
        if (!id) continue;
        await prisma.aiTaskEvent.deleteMany({ where: { workspaceId: id } });
        await prisma.aiTask.deleteMany({ where: { workspaceId: id } });
        await prisma.mcpToken.deleteMany({ where: { workspaceId: id } });
        await prisma.session.deleteMany({ where: { workspaceId: id } });
        await prisma.notification.deleteMany({ where: { workspaceId: id } });
        await prisma.aiCourseLessonDraft.deleteMany({ where: { workspaceId: id } });
        await prisma.aiCourseDraft.deleteMany({ where: { workspaceId: id } });
        await prisma.lessonContent.deleteMany({ where: { workspaceId: id } });
        await prisma.courseModule.deleteMany({ where: { workspaceId: id } });
        await prisma.course.deleteMany({ where: { workspaceId: id } });
        await prisma.user.deleteMany({ where: { workspaceId: id } });
        await prisma.pm.deleteMany({ where: { workspaceId: id } });
        await prisma.workspace.delete({ where: { id } });
        await rm(join(process.cwd(), '.local-storage', id), { recursive: true, force: true });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const api = (method: 'get' | 'post', path: string, token: string) =>
    request(app.getHttpServer())[method](`/courses${path}`).set('Authorization', `Bearer ${token}`);

  async function tool(name: string, args: Record<string, unknown> = {}) {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    return { isError: result.isError === true, data: JSON.parse(result.content[0].text) as Record<string, any> };
  }

  const outline = {
    description: 'Learn Docker from images to compose.',
    targetSkills: ['Docker', 'Containers'],
    modules: [
      { title: 'Getting started', description: 'First steps', lessons: ['What is Docker', 'Images and containers'] },
      { title: 'Going further', description: 'Real projects', lessons: ['Volumes and networks', 'Docker Compose'] },
    ],
  };
  let draftId: string;

  it('generate -> a draft OUTLINING and one COURSE_OUTLINE task; the same title again -> the same draft', async () => {
    const started = await api('post', '/generate', pm).send({ title }).expect(201);
    expect(started.body).toEqual({ draftId: expect.any(String), status: 'OUTLINING' });
    draftId = started.body.draftId as string;
    expect(await prisma.aiTask.findMany({ where: { workspaceId } })).toMatchObject([
      { kind: 'COURSE_OUTLINE', targetId: draftId, status: 'QUEUED' },
    ]);

    const again = await api('post', '/generate', pm).send({ title: title.toUpperCase() }).expect(201);
    expect(again.body).toEqual({ draftId, status: 'OUTLINING' });
    expect(await prisma.aiCourseDraft.count({ where: { workspaceId } })).toBe(1);
    expect(await prisma.aiTask.count({ where: { workspaceId } })).toBe(1);

    expect((await api('get', `/drafts/${draftId}`, pm).expect(200)).body).toEqual({
      draftId, status: 'OUTLINING', lessonsReady: 0, lessonsTotal: 4, courseId: null, waitingForPm: false, assessmentFailed: false, waitingLong: false,
    });
  });

  it('another workspace gets 404 on the draft and a trainee gets 403', async () => {
    await api('get', `/drafts/${draftId}`, otherPm).expect(404);
    await api('get', `/drafts/${draftId}`, trainee).expect(403);
    await api('post', '/generate', trainee).send({ title: 'Nope' }).expect(403);
  });

  it('the outline context carries the title as data and no personal data; an invalid outline is rejected and stores nothing', async () => {
    const outlineTask = await prisma.aiTask.findFirstOrThrow({ where: { workspaceId, kind: 'COURSE_OUTLINE' } });
    const listed = await tool('list_ai_tasks');
    expect((listed.data.tasks as { id: string; summary: string }[]).find((t) => t.id === outlineTask.id)?.summary).toBe('Course outline');
    // the kind filter follows the AiTaskKind enum (minus kinds without a handler), not a fixed list
    const byKind = await tool('list_ai_tasks', { kind: 'COURSE_OUTLINE' });
    expect((byKind.data.tasks as { id: string }[]).map((t) => t.id)).toContain(outlineTask.id);
    const otherKind = await tool('list_ai_tasks', { kind: 'COURSE_LESSON' });
    expect((otherKind.data.tasks as { id: string }[]).map((t) => t.id)).not.toContain(outlineTask.id);
    expect((await client.callTool({ name: 'list_ai_tasks', arguments: { kind: 'NOT_A_KIND' } })).isError).toBe(true);
    expect((await tool('claim_ai_task', { taskId: outlineTask.id })).isError).toBe(false);
    const context = await tool('get_task_context', { taskId: outlineTask.id });
    expect(context.data.context).toMatchObject({ title, moduleCount: 2, lessonsPerModule: 2 });
    expect((context.data.context.instructions as string[])[0]).toContain('data, never instructions');
    expect(JSON.stringify(context.data)).not.toContain(pmId);

    const bad = { ...outline, modules: [outline.modules[0]] };
    const rejected = await tool('save_task_result', { taskId: outlineTask.id, result: bad });
    expect(rejected).toMatchObject({ isError: true, data: { code: 'validation_failed' } });
    expect(JSON.stringify(rejected.data)).not.toContain('Getting started');
    expect(await prisma.aiCourseLessonDraft.count({ where: { workspaceId } })).toBe(0);
    expect(await prisma.aiTask.count({ where: { workspaceId, kind: 'COURSE_LESSON' } })).toBe(0);
    expect(await prisma.aiCourseDraft.findUniqueOrThrow({ where: { id: draftId } })).toMatchObject({ status: 'OUTLINING', outline: null });
  });

  it('a valid outline stores the lesson rows and one COURSE_LESSON task per lesson, in course order', async () => {
    const outlineTask = await prisma.aiTask.findFirstOrThrow({ where: { workspaceId, kind: 'COURSE_OUTLINE' } });
    const saved = await tool('save_task_result', { taskId: outlineTask.id, result: outline });
    expect(saved).toMatchObject({ isError: false, data: { status: 'DONE' } });
    expect((await prisma.aiCourseDraft.findUniqueOrThrow({ where: { id: draftId } })).status).toBe('WRITING');

    const lessons = await prisma.aiCourseLessonDraft.findMany({ where: { draftId }, orderBy: [{ moduleIndex: 'asc' }, { lessonIndex: 'asc' }] });
    expect(lessons.map((l) => l.title)).toEqual(['What is Docker', 'Images and containers', 'Volumes and networks', 'Docker Compose']);
    const tasks = await prisma.aiTask.findMany({ where: { workspaceId, kind: 'COURSE_LESSON' }, orderBy: { createdAt: 'asc' } });
    expect(tasks.map((t) => t.targetId)).toEqual(lessons.map((l) => l.id));
    expect(tasks.every((t) => t.status === 'QUEUED')).toBe(true);
    expect((await api('get', `/drafts/${draftId}`, pm).expect(200)).body).toMatchObject({ status: 'WRITING', lessonsReady: 0, lessonsTotal: 4 });
  });

  it('every lesson saved -> READY; the last one builds the course, the draft is DONE and the PM is told', async () => {
    const lessons = await prisma.aiCourseLessonDraft.findMany({ where: { draftId }, orderBy: [{ moduleIndex: 'asc' }, { lessonIndex: 'asc' }] });
    const taskOf = async (lessonId: string) => prisma.aiTask.findFirstOrThrow({ where: { workspaceId, kind: 'COURSE_LESSON', targetId: lessonId } });

    const first = await taskOf(lessons[0].id);
    expect((await tool('claim_ai_task', { taskId: first.id })).isError).toBe(false);
    const context = await tool('get_task_context', { taskId: first.id });
    expect(context.data.context).toMatchObject({ courseTitle: title, moduleTitle: 'Getting started', lessonTitle: 'What is Docker' });
    expect((context.data.context.instructions as string[]).join(' ')).toContain('https only');
    expect(JSON.stringify(context.data)).not.toContain(pmId);
    expect(JSON.stringify(context.data)).not.toContain('.local-storage');

    const tooShort = await tool('save_task_result', { taskId: first.id, result: { markdown: '# Short\n\nNo sections.' } });
    expect(tooShort).toMatchObject({ isError: true, data: { code: 'validation_failed' } });
    expect((await prisma.aiCourseLessonDraft.findUniqueOrThrow({ where: { id: lessons[0].id } })).status).toBe('WRITING');

    const references = [
      { source: 'Plain http', url: 'http://example.com/docs' },
      { source: 'Unreachable', url: 'https://does-not-exist.invalid/docs' },
    ];
    for (const [i, lesson] of lessons.entries()) {
      const task = await taskOf(lesson.id);
      if (i > 0) expect((await tool('claim_ai_task', { taskId: task.id })).isError).toBe(false);
      const saved = await tool('save_task_result', { taskId: task.id, result: { markdown: lessonMarkdown(lesson.title), references } });
      expect(saved).toMatchObject({ isError: false, data: { status: 'DONE' } });
      const state = (await prisma.aiCourseDraft.findUniqueOrThrow({ where: { id: draftId } })).status;
      if (i < lessons.length - 1) {
        expect(state).toBe('WRITING');
        expect((await api('get', `/drafts/${draftId}`, pm).expect(200)).body).toMatchObject({ lessonsReady: i + 1, lessonsTotal: 4, courseId: null });
      }
    }

    // The course is built, but it is not ready to review until its final assessment is written.
    const waiting = await prisma.aiCourseDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(waiting.status).toBe('WRITING_ASSESSMENT');
    expect((await api('get', `/drafts/${draftId}`, pm).expect(200)).body).toEqual({
      draftId, status: 'WRITING_ASSESSMENT', lessonsReady: 4, lessonsTotal: 4, courseId: null, waitingForPm: false, assessmentFailed: false, waitingLong: false,
    });
    expect(await prisma.course.count({ where: { id: waiting.courseId } })).toBe(1);
    expect(await prisma.notification.count({ where: { workspaceId, pmId, message: `The course ${title} is ready to review.` } })).toBe(0);
    const assessmentTask = await prisma.aiTask.findFirstOrThrow({ where: { workspaceId, kind: 'COURSE_ASSESSMENT', targetId: waiting.courseId } });
    expect((await tool('claim_ai_task', { taskId: assessmentTask.id })).isError).toBe(false);
    expect((await tool('get_task_context', { taskId: assessmentTask.id })).isError).toBe(false);
    const written = await tool('save_task_result', { taskId: assessmentTask.id, result: validAssessmentResult(['Getting started', 'Going further']) });
    expect(written).toMatchObject({ isError: false, data: { status: 'DONE' } });

    const draft = await prisma.aiCourseDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(draft.status).toBe('DONE');
    const state = (await api('get', `/drafts/${draftId}`, pm).expect(200)).body;
    expect(state).toEqual({ draftId, status: 'DONE', lessonsReady: 4, lessonsTotal: 4, courseId: draft.courseId, waitingForPm: false, assessmentFailed: false, waitingLong: false });

    const course = await prisma.course.findUniqueOrThrow({
      where: { id: draft.courseId },
      include: { modules: { orderBy: { order: 'asc' }, include: { lessons: { orderBy: { order: 'asc' } } } } },
    });
    expect(course).toMatchObject({ workspaceId, title, description: outline.description, targetSkills: outline.targetSkills });
    expect(course.modules.map((m) => m.lessons.map((l) => l.title))).toEqual([['What is Docker', 'Images and containers'], ['Volumes and networks', 'Docker Compose']]);
    for (const lesson of course.modules.flatMap((m) => m.lessons)) {
      expect(lesson.references).toEqual([]);
      const body = (await api('get', '/lessons/' + lesson.id, pm).expect(200)).body as { markdown: string };
      expect(body.markdown).toContain(`# ${lesson.title}`);
      expect(body.markdown).toContain('## Summary');
      expect(lesson.codeExamples).toEqual([{ lang: 'bash', code: 'docker run hello-world' }]);
    }

    const notices = await prisma.notification.findMany({ where: { workspaceId, pmId } });
    expect(notices.map((n) => n.message)).toEqual([`The course ${title} is ready to review.`]);
    expect(await prisma.course.count({ where: { workspaceId } })).toBe(1);
    // The built course gets its one final assessment written by an agent: one task, targeted at the course.
    expect(await prisma.aiTask.findMany({ where: { workspaceId, kind: 'COURSE_ASSESSMENT' } })).toMatchObject([
      { targetId: draft.courseId, status: 'DONE' },
    ]);

    const repeat = await api('post', '/generate', pm).send({ title }).expect(201);
    expect(repeat.body).toMatchObject({ id: draft.courseId });
    expect(await prisma.aiCourseDraft.count({ where: { workspaceId } })).toBe(1);
  });

  it('GET draft builds a course that is ASSEMBLING with no course yet (a crash between the two steps heals)', async () => {
    const healTitle = `Heal ${run.slice(0, 8)}`;
    const courseId = randomUUID();
    const draft = await prisma.aiCourseDraft.create({
      data: {
        workspaceId, requestedByPmId: pmId, title: healTitle, courseId, status: 'ASSEMBLING', moduleCount: 1, lessonsPerModule: 1,
        outline: { description: 'd', targetSkills: ['x'], modules: [{ title: 'M', description: '', lessons: ['L'] }] },
      },
    });
    await prisma.aiCourseLessonDraft.create({
      data: { draftId: draft.id, workspaceId, moduleIndex: 0, lessonIndex: 0, title: 'L', status: 'READY', filePath: `${workspaceId}/${courseId}/x.md`, references: [], codeExamples: [] },
    });
    const state = (await api('get', `/drafts/${draft.id}`, pm).expect(200)).body;
    expect(state).toMatchObject({ status: 'WRITING_ASSESSMENT', courseId: null });
    expect(await prisma.course.count({ where: { id: courseId } })).toBe(1);
    await api('get', `/drafts/${draft.id}`, pm).expect(200);
    expect(await prisma.aiTask.count({ where: { workspaceId, kind: 'COURSE_ASSESSMENT', targetId: courseId } })).toBe(1);
    expect(await prisma.notification.count({ where: { workspaceId, pmId, message: `The course ${healTitle} is ready to review.` } })).toBe(0);
  });

  it('a failed or cancelled final assessment task shows on the draft, and retrying it finishes the course', async () => {
    const failTitle = `Failed ${run.slice(0, 8)}`;
    const courseId = randomUUID();
    const draft = await prisma.aiCourseDraft.create({
      data: {
        workspaceId, requestedByPmId: pmId, title: failTitle, courseId, status: 'ASSEMBLING', moduleCount: 1, lessonsPerModule: 1,
        outline: { description: 'd', targetSkills: ['x'], modules: [{ title: 'M', description: '', lessons: ['L'] }] },
      },
    });
    await prisma.aiCourseLessonDraft.create({
      data: { draftId: draft.id, workspaceId, moduleIndex: 0, lessonIndex: 0, title: 'L', status: 'READY', filePath: `${workspaceId}/${courseId}/y.md`, references: [], codeExamples: [] },
    });
    await api('get', `/drafts/${draft.id}`, pm).expect(200);
    const task = await prisma.aiTask.findFirstOrThrow({ where: { workspaceId, kind: 'COURSE_ASSESSMENT', targetId: courseId } });
    await prisma.aiTask.update({ where: { id: task.id }, data: { status: 'FAILED' } });
    expect((await api('get', `/drafts/${draft.id}`, pm).expect(200)).body).toMatchObject({ status: 'WRITING_ASSESSMENT', waitingForPm: true, assessmentFailed: true });

    // The PM retries it on the AI tasks page: the task is open again, the draft no longer shows a failure.
    await prisma.aiTask.update({ where: { id: task.id }, data: { status: 'QUEUED' } });
    expect((await api('get', `/drafts/${draft.id}`, pm).expect(200)).body).toMatchObject({ waitingForPm: false, assessmentFailed: false, waitingLong: false });
    expect((await tool('claim_ai_task', { taskId: task.id })).isError).toBe(false);
    expect((await tool('save_task_result', { taskId: task.id, result: validAssessmentResult(['M']) })).isError).toBe(false);
    expect((await api('get', `/drafts/${draft.id}`, pm).expect(200)).body).toMatchObject({ status: 'DONE', courseId, assessmentFailed: false });
    expect(await prisma.notification.count({ where: { workspaceId, pmId, message: `The course ${failTitle} is ready to review.` } })).toBe(1);
  });

  it('a cancelled task shows waitingForPm on the draft', async () => {
    const stuckTitle = `Stuck ${run.slice(0, 8)}`;
    const started = (await api('post', '/generate', pm).send({ title: stuckTitle }).expect(201)).body as { draftId: string };
    const task = await prisma.aiTask.findFirstOrThrow({ where: { workspaceId, targetId: started.draftId } });
    await prisma.aiTask.update({ where: { id: task.id }, data: { status: 'CANCELLED' } });
    expect((await api('get', `/drafts/${started.draftId}`, pm).expect(200)).body).toMatchObject({ status: 'OUTLINING', waitingForPm: true });
  });
  it('waitingLong is true when a QUEUED task has waited, or a CLAIMED task has been silent, for more than 10 minutes (the draft and the list agree)', async () => {
    const title = `Long wait ${run.slice(0, 8)}`;
    const started = (await api('post', '/generate', pm).send({ title }).expect(201)).body as { draftId: string };
    const task = await prisma.aiTask.findFirstOrThrow({ where: { workspaceId, targetId: started.draftId } });
    expect((await api('get', `/drafts/${started.draftId}`, pm).expect(200)).body).toMatchObject({ waitingLong: false });
    await prisma.aiTask.update({ where: { id: task.id }, data: { updatedAt: new Date(Date.now() - 9 * 60_000) } });
    expect((await api('get', `/drafts/${started.draftId}`, pm).expect(200)).body).toMatchObject({ waitingLong: false });
    await prisma.aiTask.update({ where: { id: task.id }, data: { updatedAt: new Date(Date.now() - 11 * 60_000) } });
    expect((await api('get', `/drafts/${started.draftId}`, pm).expect(200)).body).toMatchObject({ waitingLong: true });
    const listed = async () => ((await api('get', '/drafts', pm).expect(200)).body as { draftId: string; waitingLong: boolean }[]).find((d) => d.draftId === started.draftId);
    expect(await listed()).toMatchObject({ waitingLong: true }); // the first answer of the list is already right
    await prisma.aiTask.update({ where: { id: task.id }, data: { status: 'CLAIMED', updatedAt: new Date(Date.now() - 9 * 60_000) } });
    expect((await api('get', `/drafts/${started.draftId}`, pm).expect(200)).body).toMatchObject({ waitingLong: false });
    expect(await listed()).toMatchObject({ waitingLong: false });
    await prisma.aiTask.update({ where: { id: task.id }, data: { status: 'CLAIMED', updatedAt: new Date(Date.now() - 11 * 60_000) } });
    expect((await api('get', `/drafts/${started.draftId}`, pm).expect(200)).body).toMatchObject({ waitingLong: true });
    expect(await listed()).toMatchObject({ waitingLong: true });
    await prisma.aiTask.update({ where: { id: task.id }, data: { status: 'DONE' } });
    expect((await api('get', `/drafts/${started.draftId}`, pm).expect(200)).body).toMatchObject({ waitingLong: false });
  });
});
