/**
 * The PM's confirmation of a course final assessment, against REAL PostgreSQL and a real MCP client over HTTP: the agent saves a draft,
 * the trainee sees nothing, the PM changes marks and confirms, the server recomputes the score, and the trainee sees it. A weekly
 * Progress Check keeps its report as before, and the migration backfill turns an old reported course final into one waiting for review.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { AiAssessmentQuestion } from '@bs23/contracts';
import { AiAssessmentModule } from '../src/modules/ai-assessment/ai-assessment.module.js';
import { McpModule } from '../src/modules/mcp/mcp.module.js';
import { McpTokensService } from '../src/modules/mcp-tokens/mcp-tokens.service.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('Course final review e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

type ToolResult = { isError?: boolean; content: { text: string }[] };
type Detail = {
  reportState: string; score: number | null; reviewable: boolean; confirmedAt: string | null; confirmedByName: string | null;
  report: { score: number; transcript: { questionId: number; type: string; score: number; comment: string }[] } | null;
};

const setup = { candidate: { fullName: 'Rina Zebrowski', employeeId: 'EMP-1', totalExperience: 'In training' }, topics: ['Git'], depth: 'INTERMEDIATE', durationMin: 30, topicExperience: 'tasks', types: ['AUTO'] };
const questions: AiAssessmentQuestion[] = [
  { id: 1, type: 'MCQ', topic: 'Git', text: 'Rebase?', options: ['a', 'b', 'c', 'd'], correctOption: 2, expectedPoints: [] },
  { id: 2, type: 'THEORY', topic: 'Git', text: 'Explain merge.', options: [], correctOption: null, expectedPoints: ['two parents'] },
  { id: 3, type: 'HANDS_ON', topic: 'Git', text: 'Resolve a conflict.', options: [], correctOption: null, expectedPoints: ['markers'] },
];
const answers = [
  { questionId: 1, answer: '', selectedOption: 2, secondsTaken: 5 },
  { questionId: 2, answer: 'A merge has two parents.', selectedOption: null, secondsTaken: 60 },
  { questionId: 3, answer: 'Edit the markers.', selectedOption: null, secondsTaken: 60 },
];

describe.skipIf(!url)('PM confirms the grades of a course final against PostgreSQL', () => {
  const run = randomUUID();
  const [pmA, pmB, pmC, trainee, other] = ['PM-A', 'PM-B', 'PM-C', 'T1', 'T2'].map((n) => `${n}-${run}`) as [string, string, string, string, string];
  let wsA: string;
  let wsB: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let client: Client;
  let tokens: Record<string, string>;
  let courseId: string;

  beforeAll(async () => {
    const secret = randomBytes(48).toString('hex');
    const config = new ConfigService({ DATABASE_URL: url, JWT_ACCESS_SECRET: secret, JWT_REFRESH_SECRET: randomBytes(48).toString('hex'), WEB_APP_URL: 'http://localhost:3000', MAIL_PROVIDER: 'console' });
    prisma = new PrismaService(config);
    wsA = (await prisma.workspace.create({ data: { name: 'Review A', slug: `rv-a-${run}` } })).id;
    wsB = (await prisma.workspace.create({ data: { name: 'Review B', slug: `rv-b-${run}` } })).id;
    await prisma.pm.createMany({
      data: [[pmA, wsA], [pmB, wsA], [pmC, wsB]].map(([id, ws]) => ({ pmId: id!, workspaceId: ws!, name: `Name ${id}`, email: `${id}@example.test` })),
    });
    for (const id of [trainee, other]) {
      await prisma.user.create({
        data: { userId: id, workspaceId: wsA, pmId: pmA, name: id === trainee ? 'Rina Zebrowski' : 'Other', email: `${id}@example.test`, resource: 'TRAINEE', position: 'BACKEND', attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false },
      });
    }
    courseId = (await prisma.course.create({ data: { workspaceId: wsA, title: `Git for Beginners ${run.slice(0, 6)}`, slug: `git-${run.slice(0, 8)}`, description: 'd', targetSkills: [], isApproved: true } })).id;
    // The trainee reads the final assessment of a course only while the course is assigned to them.
    await prisma.courseAssignment.create({ data: { workspaceId: wsA, courseId, userId: trainee, assignedById: pmA } });
    const jwt = new JwtService();
    const sign = async (owner: { userId: string } | { pmId: string }, workspaceId: string) => {
      const session = await prisma.session.create({ data: { ...owner, workspaceId, tokenHash: randomUUID(), device: 'review e2e', expiresAt: new Date(Date.now() + 600_000) } });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    tokens = { pmA: await sign({ pmId: pmA }, wsA), pmB: await sign({ pmId: pmB }, wsA), pmC: await sign({ pmId: pmC }, wsB), trainee: await sign({ userId: trainee }, wsA), other: await sign({ userId: other }, wsA) };

    const module = await Test.createTestingModule({ imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, AiAssessmentModule, McpModule] })
      .overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma)
      .compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const mcpUrl = new URL(`http://localhost:${(app.getHttpServer().address() as AddressInfo).port}/mcp`);
    const agent = (await module.get(McpTokensService).create({ sub: pmA, sid: 's', workspaceId: wsA, role: 'PM' }, { name: 'e2e' })).token;
    client = new Client({ name: 'e2e', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${agent}` } } }));
  }, 30_000);

  afterAll(async () => {
    try {
      await client?.close().catch(() => undefined);
      for (const where of [{ workspaceId: wsA }, { workspaceId: wsB }].filter((w) => w.workspaceId)) {
        await prisma.aiTaskEvent.deleteMany({ where });
        await prisma.aiTask.deleteMany({ where });
        await prisma.mcpToken.deleteMany({ where });
        await prisma.finalAssessmentEvent.deleteMany({ where });
        await prisma.finalAssessment.deleteMany({ where });
        await prisma.session.deleteMany({ where });
        await prisma.notification.deleteMany({ where });
        await prisma.courseAssignment.deleteMany({ where });
        await prisma.course.deleteMany({ where });
        await prisma.xpReview.deleteMany({ where });
        await prisma.xpEvent.deleteMany({ where });
        await prisma.xpRule.deleteMany({ where });
        await prisma.user.deleteMany({ where });
        await prisma.pm.deleteMany({ where });
        await prisma.workspace.delete({ where: { id: where.workspaceId } });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const http = (method: 'get' | 'post', path: string, token: string) => request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
  async function tool(name: string, args: Record<string, unknown> = {}) {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) as Record<string, any> };
  }
  const submitted = (period: 'COURSE' | 'WEEKLY', userId: string, extra: Record<string, unknown> = {}) =>
    prisma.finalAssessment.create({
      data: {
        workspaceId: wsA, userId, createdById: pmA, period, courseId: period === 'COURSE' ? courseId : null,
        periodStart: new Date('2026-12-01'), periodEnd: new Date('2026-12-07'), assessmentDate: new Date('2026-12-07'), durationMin: 30,
        setup: setup as never, questions: questions as never, answers: answers as never, status: 'SUBMITTED', startedAt: new Date(), submittedAt: new Date(), submitReason: 'MANUAL', ...extra,
      },
    });
  /** The agent grades the two written questions over MCP, as the real PROGRESS_REPORT task does. */
  async function agentGrades(assessmentId: string, scores: [number, number]) {
    const task = await prisma.aiTask.create({ data: { workspaceId: wsA, kind: 'PROGRESS_REPORT', targetId: assessmentId } });
    expect((await tool('claim_ai_task', { taskId: task.id })).isError).toBe(false);
    expect((await tool('get_task_context', { taskId: task.id })).isError).toBe(false);
    const saved = await tool('save_task_result', {
      taskId: task.id,
      result: {
        answers: [{ questionId: 2, score: scores[0], comment: 'Agent comment on 2.' }, { questionId: 3, score: scores[1], comment: 'Agent comment on 3.' }],
        summary: 'Agent summary.', gaps: [], lessonPlan: [], aiUse: { likelihood: 'LOW', signals: [] },
      },
    });
    expect(saved).toMatchObject({ isError: false, data: { status: 'DONE' } });
    return task.id;
  }
  const detailOf = async (id: string, token = tokens.pmA!) => (await http('get', `/pm/ai-assessment/assessments/${id}`, token).expect(200)).body as Detail;

  let finalId: string;
  let taskId: string;

  it('the agent saves a draft: the PM is told, and the trainee gets no score, marks, comments or report in any response', async () => {
    finalId = (await submitted('COURSE', trainee)).id;
    taskId = await agentGrades(finalId, [80, 60]);

    const row = await prisma.finalAssessment.findUniqueOrThrow({ where: { id: finalId } });
    expect(row.agentReport).not.toBeNull();
    expect(row.reportConfirmedAt).toBeNull();
    expect(row.reportConfirmedById).toBeNull();
    for (const pmId of [pmA, pmB]) {
      expect(await prisma.notification.count({ where: { pmId, category: 'Final assessment', message: { contains: 'is ready for your review' } } })).toBe(1);
    }
    expect(await detailOf(finalId)).toMatchObject({ reportState: 'WAITING_FOR_REVIEW', score: null, reviewable: true });
    const list = (await http('get', `/pm/ai-assessment/assessments?courseId=${courseId}`, tokens.pmA!).expect(200)).body as { id: string; score: number | null; reportState: string }[];
    expect(list.find((i) => i.id === finalId)).toMatchObject({ score: null, reportState: 'WAITING_FOR_REVIEW' });

    for (const path of ['/me/final-assessments', `/me/final-assessments/${finalId}`]) {
      const text = JSON.stringify((await http('get', path, tokens.trainee!).expect(200)).body);
      for (const hidden of ['Agent comment', 'Agent summary', 'agentReport', 'transcript', 'correctOption', 'expectedPoints']) expect(text).not.toContain(hidden);
      expect(text).not.toMatch(/"score":\s*\d/);
      expect(text).not.toMatch(/"result":\s*\{/);
    }
  });

  it('a USER, a PM of another workspace, and a bad body cannot confirm; nothing changes', async () => {
    const path = `/pm/ai-assessment/assessments/${finalId}/confirm`;
    await http('post', path, tokens.trainee!).send({ marks: [] }).expect(403);
    await http('post', path, tokens.pmC!).send({ marks: [] }).expect(404);
    for (const marks of [
      [{ questionId: 2, score: 101, comment: '' }], [{ questionId: 2, score: -1, comment: '' }], [{ questionId: 2, score: 5.5, comment: '' }],
      [{ questionId: 9, score: 5, comment: '' }], [{ questionId: 1, score: 0, comment: '' }],
    ]) await http('post', path, tokens.pmA!).send({ marks }).expect(400);
    expect((await prisma.finalAssessment.findUniqueOrThrow({ where: { id: finalId } })).reportConfirmedAt).toBeNull();
  });

  it('the PM edits two marks and confirms: the server recomputes the score, the trainee is told and sees it', async () => {
    const path = `/pm/ai-assessment/assessments/${finalId}/confirm`;
    const confirmed = (await http('post', path, tokens.pmB!).send({ marks: [{ questionId: 2, score: 100, comment: 'Excellent.' }, { questionId: 3, score: 20, comment: 'Needs the markers.' }], score: 5 }).expect(201)).body as Detail;
    // MCQ 100, theory 100, code 20: the average is 73, whatever the client sent.
    expect(confirmed).toMatchObject({ score: 73, reviewable: false, reportState: 'READY', confirmedByName: `Name ${pmB}` });
    expect(confirmed.confirmedAt).not.toBeNull();

    const row = await prisma.finalAssessment.findUniqueOrThrow({ where: { id: finalId } });
    expect(row).toMatchObject({ reportConfirmedById: pmB });
    expect((row.report as { score: number }).score).toBe(73);
    expect((row.agentReport as { transcript: { score: number }[] }).transcript.map((t) => t.score)).toEqual([100, 80, 60]);

    const audit = await prisma.aiTaskEvent.findFirstOrThrow({ where: { taskId, action: 'REVIEWED' } });
    expect(audit).toMatchObject({ pmId: pmB, detail: { changed: 2, questions: 3 } });
    expect(JSON.stringify(audit.detail)).not.toContain('Excellent');
    expect(await prisma.notification.count({ where: { userId: trainee, category: 'Progress Check result' } })).toBe(1);

    const mine = (await http('get', '/me/final-assessments', tokens.trainee!).expect(200)).body as { id: string; score: number | null }[];
    expect(mine.find((m) => m.id === finalId)!.score).toBe(73);
    const view = (await http('get', `/me/final-assessments/${finalId}`, tokens.trainee!).expect(200)).body as { result: { score: number; items: { questionId: number; score: number; comment: string }[] } };
    expect(view.result.score).toBe(73);
    expect(view.result.items.map((i) => [i.questionId, i.score, i.comment])).toEqual([[1, 100, expect.any(String)], [2, 100, 'Excellent.'], [3, 20, 'Needs the markers.']]);
    expect(JSON.stringify(view)).not.toContain('Agent comment');
    expect(JSON.stringify(view)).not.toContain('correctOption');
    await http('get', `/me/final-assessments/${finalId}`, tokens.other!).expect(404);
  });

  it('a second confirm is a 409 and changes nothing', async () => {
    const before = await prisma.finalAssessment.findUniqueOrThrow({ where: { id: finalId } });
    await http('post', `/pm/ai-assessment/assessments/${finalId}/confirm`, tokens.pmA!).send({ marks: [{ questionId: 2, score: 0, comment: '' }] }).expect(409);
    const after = await prisma.finalAssessment.findUniqueOrThrow({ where: { id: finalId } });
    expect(after.report).toEqual(before.report);
    expect(after.reportConfirmedAt).toEqual(before.reportConfirmedAt);
    expect(await prisma.aiTaskEvent.count({ where: { taskId, action: 'REVIEWED' } })).toBe(1);
  });

  it('two confirms at the same time: one wins, the other is a 409', async () => {
    const id = (await submitted('COURSE', other)).id;
    await agentGrades(id, [50, 50]);
    const send = (token: string) => http('post', `/pm/ai-assessment/assessments/${id}/confirm`, token).send({ marks: [] });
    const statuses = (await Promise.all([send(tokens.pmA!), send(tokens.pmB!)])).map((r) => r.status).toSorted((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
    expect(await prisma.notification.count({ where: { userId: other, category: 'Progress Check result' } })).toBe(1);
  });

  it('a weekly Progress Check keeps its report as before: written at once, no review, no confirm', async () => {
    const id = (await submitted('WEEKLY', trainee)).id;
    await agentGrades(id, [90, 70]);
    expect(await detailOf(id)).toMatchObject({ reportState: 'READY', reviewable: false, confirmedAt: null, score: 87 });
    const row = await prisma.finalAssessment.findUniqueOrThrow({ where: { id } });
    expect(row.agentReport).toBeNull();
    await http('post', `/pm/ai-assessment/assessments/${id}/confirm`, tokens.pmA!).send({ marks: [] }).expect(409);
    expect(await prisma.notification.count({ where: { pmId: pmA, title: 'Progress Check report ready' } })).toBe(1);
  });

  it('the migration backfill turns a reported course final into one waiting for review', async () => {
    const oldCourse = await prisma.course.create({ data: { workspaceId: wsA, title: 'Old course', slug: `old-${run.slice(0, 8)}`, description: 'd', targetSkills: [], isApproved: true } });
    await prisma.courseAssignment.create({ data: { workspaceId: wsA, courseId: oldCourse.id, userId: trainee, assignedById: pmA } });
    const stale = await submitted('COURSE', trainee, {
      courseId: oldCourse.id,
      report: { score: 66, verdict: 'NEED_IMPROVEMENT', transcript: [{ questionId: 1, type: 'MCQ', topic: 'Git', question: 'Q', options: [], correctOption: null, answer: '', score: 66, comment: 'c' }], aiUse: { likelihood: 'LOW', signals: [], protections: [], disclaimer: '' }, gaps: [], lessonPlan: [], summary: '' },
    });
    const sql = readFileSync(join(process.cwd(), 'prisma/migrations/20261218090000_course_final_pm_review/migration.sql'), 'utf8');
    const update = sql.split(';').map((s) => s.replace(/^(\s*--.*\n)+/gm, '').trim()).find((s) => s.startsWith('UPDATE "FinalAssessment"'));
    expect(update).toBeDefined();
    await prisma.$executeRawUnsafe(update!);
    const row = await prisma.finalAssessment.findUniqueOrThrow({ where: { id: stale.id } });
    expect(row.agentReport).toEqual(row.report);
    expect(row.reportConfirmedAt).toBeNull();
    expect(await detailOf(stale.id)).toMatchObject({ reportState: 'WAITING_FOR_REVIEW', score: null, reviewable: true });
    const view = JSON.stringify((await http('get', `/me/final-assessments/${stale.id}`, tokens.trainee!).expect(200)).body);
    expect(view).not.toMatch(/"score":\s*\d/);
  });
});
