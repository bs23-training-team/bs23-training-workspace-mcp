/**
 * F2 end to end: a PM saves the assessment configuration, a Claude agent writes the question set through the MCP
 * server (real MCP client over HTTP), and the trainee's page sees the questions. REAL PostgreSQL, no OpenRouter.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AssessmentModule } from '../../src/modules/assessment/assessment.module.js';
import type { PlannedQuestion } from '../../src/modules/assessment/expertise-question-plan.js';
import { AiTaskService } from '../../src/modules/ai-tasks/index.js';
import { McpModule } from '../../src/modules/mcp/mcp.module.js';
import { McpTokensService } from '../../src/modules/mcp-tokens/mcp-tokens.service.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('F2 MCP e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

const form = {
  q1: 'Currently learning',
  q2: ['Web Development'],
  q3: ['Backend'],
  q4: ['SQL'],
  skillAnswers: { SQL: { q5: 'Understand the basics', q6: 'Less than 1 month', q7: 'Have studied it but never used it' } },
  q8: ['No projects yet'],
  q10: { skills: ['SQL'] },
};
const configuration = { durationMin: 15, totalMarks: 20 };

type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };

describe.skipIf(!url)('F2 question set through MCP against PostgreSQL', () => {
  const run = randomUUID();
  const pmId = `PM-${run}`;
  const userId = `BS-${run}`;
  let workspaceId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let mcpUrl: URL;
  let pm: string;
  let trainee: string;
  let agentToken: string;
  let client: Client;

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
    workspaceId = (await prisma.workspace.create({ data: { name: 'F2 MCP e2e', slug: `f2-mcp-${run}` } })).id;
    await prisma.pm.create({ data: { pmId, workspaceId, name: pmId, email: `${pmId}@example.test` } });
    await prisma.user.create({
      data: {
        userId, workspaceId, pmId, name: userId, email: `${userId}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
        attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
      },
    });
    await prisma.skill.create({ data: { workspaceId, name: 'SQL' } });
    await prisma.skill.create({ data: { workspaceId, name: 'React' } });
    const jwt = new JwtService();
    const token = async (owner: { userId: string } | { pmId: string }) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId, tokenHash: randomUUID(), device: 'F2 e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, trainee] = await Promise.all([token({ pmId }), token({ userId })]);

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, AssessmentModule, McpModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    mcpUrl = new URL(`http://localhost:${(app.getHttpServer().address() as AddressInfo).port}/mcp`);
    agentToken = (await module.get(McpTokensService).create({ sub: pmId, sid: 's', workspaceId, role: 'PM' }, { name: 'e2e' })).token;
    client = new Client({ name: 'e2e', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${agentToken}` } } }));
  }, 30_000);

  afterAll(async () => {
    try {
      await client?.close().catch(() => undefined);
      await prisma.aiQuestionBatch.deleteMany({ where: { workspaceId } });
      await prisma.aiTaskEvent.deleteMany({ where: { workspaceId } });
      await prisma.aiTask.deleteMany({ where: { workspaceId } });
      await prisma.mcpToken.deleteMany({ where: { workspaceId } });
      await prisma.session.deleteMany({ where: { workspaceId } });
      await prisma.notification.deleteMany({ where: { workspaceId } });
      await prisma.expertiseQuestion.deleteMany({ where: { expertiseVersion: { workspaceId } } });
      await prisma.questionOption.deleteMany({ where: { workspaceId } });
      await prisma.question.deleteMany({ where: { workspaceId } });
      await prisma.skill.deleteMany({ where: { workspaceId } });
      await prisma.expertiseVersion.deleteMany({ where: { workspaceId } });
      await prisma.user.deleteMany({ where: { workspaceId } });
      await prisma.pm.deleteMany({ where: { workspaceId } });
      await prisma.workspace.delete({ where: { id: workspaceId } });
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const api = (method: 'get' | 'post' | 'patch', path: string, token: string) =>
    request(app.getHttpServer())[method](`/assessment${path}`).set('Authorization', `Bearer ${token}`);

  async function tool(name: string, args: Record<string, unknown> = {}) {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    return { isError: result.isError === true, data: JSON.parse(result.content[0].text) as Record<string, any> };
  }

  const validSet = (plan: PlannedQuestion[]) => ({
    questions: plan.map(({ position, marks, estimatedMinutes, formats }) => ({
      position, marks, estimatedMinutes, text: `Assessment question ${position}`,
      ...(formats.includes('SHORT')
        ? { type: 'SHORT', rubric: [{ criterion: 'Explains the approach', marks }] }
        : { type: 'MCQ', options: ['A', 'B', 'C', 'D'], correctIndex: 0 }),
    })),
  });

  it('PM config save -> one QUEUED task -> agent writes the set -> trainee sees READY', async () => {
    const intake = (await api('post', '/intake', trainee).send(form).expect(200)).body as { id: string };
    expect(await prisma.aiTask.count({ where: { workspaceId } })).toBe(0);

    await api('patch', `/intakes/${intake.id}/configuration`, pm).send(configuration).expect(200);
    const queued = await prisma.aiTask.findMany({ where: { workspaceId } });
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ kind: 'QUESTION_SET', targetId: intake.id, status: 'QUEUED' });

    await api('patch', `/intakes/${intake.id}/configuration`, pm).send(configuration).expect(409);
    expect(await prisma.aiTask.count({ where: { workspaceId } })).toBe(1);

    expect((await api('post', `/intakes/${intake.id}/question-set`, trainee).expect(200)).body).toEqual({ status: 'PREPARING' });
    expect(await prisma.aiTask.count({ where: { workspaceId } })).toBe(1);

    const listed = await tool('list_ai_tasks');
    const entry = (listed.data.tasks as { id: string; summary: string }[]).find((item) => item.id === queued[0].id);
    expect(entry?.summary).toBe('Skill Assessment question set');
    expect(JSON.stringify(listed.data)).not.toContain(userId);

    expect((await tool('claim_ai_task', { taskId: queued[0].id })).isError).toBe(false);
    const context = await tool('get_task_context', { taskId: queued[0].id });
    expect(context.isError).toBe(false);
    const agentContext = context.data.context as { instructions: string[]; plan: PlannedQuestion[]; outputFormat: unknown };
    expect(agentContext.plan.length).toBeGreaterThan(0);
    expect(JSON.stringify(context.data)).not.toContain(userId);
    expect(JSON.stringify(context.data)).not.toContain('Currently learning');

    const bad = validSet(agentContext.plan);
    bad.questions[0] = { ...bad.questions[0], marks: bad.questions[0].marks + 1 };
    const rejected = await tool('save_task_result', { taskId: queued[0].id, result: bad });
    expect(rejected).toMatchObject({ isError: true, data: { code: 'validation_failed' } });
    expect(JSON.stringify(rejected.data)).not.toContain('Assessment question');
    expect(await prisma.question.count({ where: { workspaceId } })).toBe(0);
    expect(await prisma.expertiseQuestion.count({ where: { expertiseVersionId: intake.id } })).toBe(0);
    expect(await prisma.expertiseVersion.findUniqueOrThrow({ where: { id: intake.id }, select: { questionsGeneratedAt: true } }))
      .toEqual({ questionsGeneratedAt: null });
    expect((await api('post', `/intakes/${intake.id}/question-set`, trainee).expect(200)).body).toEqual({ status: 'PREPARING' });

    const saved = await tool('save_task_result', { taskId: queued[0].id, result: validSet(agentContext.plan) });
    expect(saved).toMatchObject({ isError: false, data: { status: 'DONE', questionCount: agentContext.plan.length } });
    expect(await prisma.expertiseQuestion.count({ where: { expertiseVersionId: intake.id } })).toBe(agentContext.plan.length);
    expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: queued[0].id } })).status).toBe('DONE');
    expect((await api('post', `/intakes/${intake.id}/question-set`, trainee).expect(200)).body)
      .toEqual({ status: 'READY', questionCount: agentContext.plan.length });
    expect(await prisma.aiTask.count({ where: { workspaceId } })).toBe(1);
  });

  describe('a question set of more than 10 questions is saved in batches', () => {
    let seq = 0;
    const big = { durationMin: 180, totalMarks: 100 };

    async function bigTask(intakeForm: Record<string, unknown> = form, settings = big) {
      seq += 1;
      const id = `BS-${run}-b${seq}`;
      await prisma.user.create({
        data: {
          userId: id, workspaceId, pmId, name: id, email: `${id}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
          attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
        },
      });
      const session = await prisma.session.create({
        data: { userId: id, workspaceId, tokenHash: randomUUID(), device: 'F2 e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      const token = new JwtService().sign({ sub: id, sid: session.id }, { secret: app.get(ConfigService).get('JWT_ACCESS_SECRET') as string });
      const intake = (await api('post', '/intake', token).send(intakeForm).expect(200)).body as { id: string };
      await api('patch', `/intakes/${intake.id}/configuration`, pm).send(settings).expect(200);
      const task = await prisma.aiTask.findFirstOrThrow({ where: { workspaceId, targetId: intake.id } });
      expect((await tool('claim_ai_task', { taskId: task.id })).isError).toBe(false);
      return { intakeId: intake.id, taskId: task.id };
    }

    async function planOf(taskId: string, batch: number) {
      const context = await tool('get_task_context', { taskId, batch });
      expect(context.isError).toBe(false);
      return context.data.context as { batch: number; totalBatches: number; plan: PlannedQuestion[] };
    }

    const batchResult = (plan: PlannedQuestion[], tag = 'Batched question') => ({
      questions: validSet(plan).questions.map((question) => ({ ...question, text: `${tag} ${question.position}` })),
    });
    const staged = (taskId: string) => prisma.aiQuestionBatch.count({ where: { taskId } });

    it('writes a 60-question set from 6 batches only when the last one arrives', async () => {
      const { intakeId, taskId } = await bigTask();
      const first = await planOf(taskId, 1);
      expect(first).toMatchObject({ batch: 1, totalBatches: 6 });
      expect(first.plan).toHaveLength(10);

      const plans: PlannedQuestion[][] = [first.plan];
      for (let batch = 2; batch <= 6; batch += 1) plans.push((await planOf(taskId, batch)).plan);
      expect(plans.flat().map((item) => item.position)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));

      const ok1 = await tool('save_task_result', { taskId, batch: 1, result: batchResult(plans[0]) });
      expect(ok1).toMatchObject({ isError: false, data: { status: 'CLAIMED', batch: 1, totalBatches: 6, complete: false } });

      const bad = batchResult(plans[1]);
      bad.questions[0] = { ...bad.questions[0], marks: bad.questions[0].marks + 1 };
      const rejected = await tool('save_task_result', { taskId, batch: 2, result: bad });
      expect(rejected).toMatchObject({ isError: true, data: { code: 'validation_failed' } });
      expect(await prisma.aiTask.findUniqueOrThrow({ where: { id: taskId }, select: { attempts: true } })).toEqual({ attempts: 1 });
      expect(await staged(taskId)).toBe(1);

      const repeated = batchResult(plans[1]);
      repeated.questions[0].text = 'batched   QUESTION 1';
      expect(await tool('save_task_result', { taskId, batch: 2, result: repeated })).toMatchObject({ isError: true, data: { code: 'validation_failed' } });
      expect(await staged(taskId)).toBe(1);

      expect((await tool('save_task_result', { taskId, batch: 2, result: batchResult(plans[1]) })).isError).toBe(false);
      expect(await prisma.aiTask.findUniqueOrThrow({ where: { id: taskId }, select: { attempts: true } })).toEqual({ attempts: 0 });

      expect((await tool('save_task_result', { taskId, batch: 1, result: batchResult(plans[0], 'Replaced question') })).isError).toBe(false);
      expect(await staged(taskId)).toBe(2);
      const replaced = await prisma.aiQuestionBatch.findUniqueOrThrow({ where: { taskId_batch: { taskId, batch: 1 } } });
      expect(JSON.stringify(replaced.questions)).toContain('Replaced question 1');

      for (const batch of [3, 4, 5]) expect((await tool('save_task_result', { taskId, batch, result: batchResult(plans[batch - 1]) })).isError).toBe(false);
      expect(await prisma.question.count({ where: { workspaceId, expertiseAllocation: { expertiseVersionId: intakeId } } })).toBe(0);
      expect(await prisma.expertiseQuestion.count({ where: { expertiseVersionId: intakeId } })).toBe(0);
      expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: taskId } })).status).toBe('CLAIMED');

      const done = await tool('save_task_result', { taskId, batch: 6, result: batchResult(plans[5]) });
      expect(done).toMatchObject({ isError: false, data: { status: 'DONE', questionCount: 60 } });
      expect(await prisma.expertiseQuestion.count({ where: { expertiseVersionId: intakeId } })).toBe(60);
      const rows = await prisma.expertiseQuestion.findMany({ where: { expertiseVersionId: intakeId }, select: { marks: true, estimatedMinutes: true } });
      expect(rows.reduce((sum, row) => sum + row.marks, 0)).toBe(100);
      expect(rows.reduce((sum, row) => sum + row.estimatedMinutes, 0)).toBeLessThanOrEqual(180);
      expect(await staged(taskId)).toBe(0);
    }, 30_000);

    it('plans the skills typed under Other as direct topics, never Other, and saves the set in batches', async () => {
      const typed = {
        ...form,
        q4: ['SQL', 'Other'],
        q4Other: 'Rust, Zig; Terraform',
        skillAnswers: { SQL: form.skillAnswers.SQL, Other: form.skillAnswers.SQL },
      };
      const { intakeId, taskId } = await bigTask(typed, { durationMin: 60, totalMarks: 50 });
      const first = await planOf(taskId, 1);
      expect(first.totalBatches).toBe(2);
      const second = await planOf(taskId, 2);
      const plan = [...first.plan, ...second.plan];
      expect(plan).toHaveLength(20);

      const context = (await tool('get_task_context', { taskId, batch: 1 })).data.context as {
        candidateContext: { skills: string[] };
        instructions: string[];
      };
      expect(context.candidateContext.skills).toEqual(['SQL', 'Rust', 'Zig', 'Terraform']);
      expect(JSON.stringify(context.instructions)).not.toMatch(/Rust|Zig|Terraform/);

      const direct = new Set(plan.filter((item) => item.kind === 'direct').map((item) => item.topic));
      expect(direct).toEqual(new Set(['SQL', 'Rust', 'Zig', 'Terraform']));
      expect(plan.some((item) => item.topic === 'Other')).toBe(false);
      expect(plan.filter((item) => item.kind === 'direct')).toHaveLength(14);

      expect((await tool('save_task_result', { taskId, batch: 1, result: batchResult(first.plan, 'Typed skill question') })).isError).toBe(false);
      const done = await tool('save_task_result', { taskId, batch: 2, result: batchResult(second.plan, 'Typed skill question') });
      expect(done).toMatchObject({ isError: false, data: { status: 'DONE', questionCount: 20 } });

      const rows = await prisma.expertiseQuestion.findMany({
        where: { expertiseVersionId: intakeId },
        select: { topic: true, question: { select: { skillId: true } } },
      });
      expect(rows).toHaveLength(20);
      expect(new Set(rows.map((row) => row.topic))).toEqual(new Set(plan.map((item) => item.topic)));
      expect(rows.some((row) => row.topic === 'Other')).toBe(false);
      // A typed skill has no Skill row: its questions have no skillId. SQL is in the catalogue.
      expect(rows.filter((row) => row.topic === 'Rust').every((row) => row.question.skillId === null)).toBe(true);
      expect(rows.filter((row) => row.topic === 'SQL').every((row) => row.question.skillId !== null)).toBe(true);
      expect(await staged(taskId)).toBe(0);
    }, 30_000);

    it('gives a typed name that equals a predefined skill the Skill row of that skill, and a custom name none', async () => {
      const typed = {
        ...form,
        q4: ['SQL', 'Other'],
        q4Other: 'react, Rust',
        skillAnswers: { SQL: form.skillAnswers.SQL, Other: form.skillAnswers.SQL },
      };
      const { intakeId, taskId } = await bigTask(typed, { durationMin: 60, totalMarks: 50 });
      const first = await planOf(taskId, 1);
      const second = await planOf(taskId, 2);
      const plan = [...first.plan, ...second.plan];
      expect(new Set(plan.filter((item) => item.kind === 'direct').map((item) => item.topic))).toEqual(new Set(['SQL', 'React', 'Rust']));
      expect(plan.some((item) => item.topic === 'react')).toBe(false);

      expect((await tool('save_task_result', { taskId, batch: 1, result: batchResult(first.plan, 'Matched skill question') })).isError).toBe(false);
      expect((await tool('save_task_result', { taskId, batch: 2, result: batchResult(second.plan, 'Matched skill question') })).isError).toBe(false);

      const react = await prisma.skill.findFirstOrThrow({ where: { workspaceId, name: 'React' }, select: { id: true } });
      const rows = await prisma.expertiseQuestion.findMany({
        where: { expertiseVersionId: intakeId },
        select: { topic: true, question: { select: { skillId: true } } },
      });
      const reactRows = rows.filter((row) => row.topic === 'React');
      expect(reactRows.length).toBeGreaterThan(0);
      expect(reactRows.every((row) => row.question.skillId === react.id)).toBe(true);
      const rustRows = rows.filter((row) => row.topic === 'Rust');
      expect(rustRows.length).toBeGreaterThan(0);
      expect(rustRows.every((row) => row.question.skillId === null)).toBe(true);
    }, 30_000);

    it('three rejected saves in a row fail the task, write nothing and remove the staged batches', async () => {
      const { intakeId, taskId } = await bigTask();
      const first = await planOf(taskId, 1);
      expect((await tool('save_task_result', { taskId, batch: 1, result: batchResult(first.plan) })).isError).toBe(false);
      expect(await staged(taskId)).toBe(1);
      for (let i = 0; i < 3; i += 1) {
        expect((await tool('save_task_result', { taskId, batch: 2, result: { questions: [] } })).isError).toBe(true);
      }
      expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: taskId } })).status).toBe('FAILED');
      expect(await staged(taskId)).toBe(0);
      expect(await prisma.expertiseQuestion.count({ where: { expertiseVersionId: intakeId } })).toBe(0);
    });

    it('cancelling the task removes the staged batches and writes nothing', async () => {
      const { intakeId, taskId } = await bigTask();
      const first = await planOf(taskId, 1);
      expect((await tool('save_task_result', { taskId, batch: 1, result: batchResult(first.plan) })).isError).toBe(false);
      expect(await staged(taskId)).toBe(1);
      expect((await app.get(AiTaskService).cancel({ workspaceId, pmId }, taskId)).ok).toBe(true);
      expect(await staged(taskId)).toBe(0);
      expect(await prisma.expertiseQuestion.count({ where: { expertiseVersionId: intakeId } })).toBe(0);
    });
  });
});
