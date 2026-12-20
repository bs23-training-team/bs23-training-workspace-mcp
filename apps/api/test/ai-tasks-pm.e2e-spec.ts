/**
 * PM controls for AI tasks (/pm/ai-tasks), the WAITING_FOR_PM status for trainees, the failure notice to every PM,
 * and the rule that no trainee name reaches an MCP tool result. REAL PostgreSQL and a real MCP client.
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
import { AssessmentModule } from '../src/modules/assessment/assessment.module.js';
import { McpModule } from '../src/modules/mcp/mcp.module.js';
import { AiTaskService } from '../src/modules/ai-tasks/ai-task.service.js';
import { McpTokensService } from '../src/modules/mcp-tokens/mcp-tokens.service.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('AI task PM e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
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

const NAME = 'Rina Zebrowski';

describe.skipIf(!url)('AI task PM controls against PostgreSQL', () => {
  const run = randomUUID();
  const pmA1 = `PM-A1-${run}`;
  const pmA2 = `PM-A2-${run}`;
  const pmB = `PM-B-${run}`;
  const userId = `BS-${run}`;
  let wsA: string;
  let wsB: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let aiTasks: AiTaskService;
  let tokens: { a1: string; a2: string; b: string; user: string };
  let client: Client;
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
    wsA = (await prisma.workspace.create({ data: { name: 'AI PM A', slug: `ai-pm-a-${run}` } })).id;
    wsB = (await prisma.workspace.create({ data: { name: 'AI PM B', slug: `ai-pm-b-${run}` } })).id;
    await prisma.pm.createMany({
      data: [{ pmId: pmA1, workspaceId: wsA }, { pmId: pmA2, workspaceId: wsA }, { pmId: pmB, workspaceId: wsB }]
        .map((pm) => ({ ...pm, name: pm.pmId, email: `${pm.pmId}@example.test` })),
    });
    await prisma.user.create({
      data: {
        userId, workspaceId: wsA, pmId: pmA1, name: NAME, email: `${userId}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
        attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
      },
    });
    await prisma.skill.create({ data: { workspaceId: wsA, name: 'SQL' } });
    const jwt = new JwtService();
    const sign = async (owner: { userId: string } | { pmId: string }, workspaceId: string) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId, tokenHash: randomUUID(), device: 'AI PM e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    const [a1, a2, b, user] = await Promise.all([
      sign({ pmId: pmA1 }, wsA), sign({ pmId: pmA2 }, wsA), sign({ pmId: pmB }, wsB), sign({ userId }, wsA),
    ]);
    tokens = { a1, a2, b, user };

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, AssessmentModule, McpModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    aiTasks = module.get(AiTaskService);
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const mcpUrl = new URL(`http://localhost:${(app.getHttpServer().address() as AddressInfo).port}/mcp`);
    const agent = (await module.get(McpTokensService).create({ sub: pmA1, sid: 's', workspaceId: wsA, role: 'PM' }, { name: 'e2e' })).token;
    client = new Client({ name: 'e2e', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${agent}` } } }));
  }, 30_000);

  afterAll(async () => {
    try {
      await client?.close().catch(() => undefined);
      const workspaces = [wsA, wsB].filter(Boolean);
      const where = { workspaceId: { in: workspaces } };
      await prisma.aiTaskEvent.deleteMany({ where });
      await prisma.aiTask.deleteMany({ where });
      await prisma.mcpToken.deleteMany({ where });
      await prisma.session.deleteMany({ where });
      await prisma.notification.deleteMany({ where });
      await prisma.expertiseQuestion.deleteMany({ where: { expertiseVersion: where } });
      await prisma.skill.deleteMany({ where });
      await prisma.expertiseVersion.deleteMany({ where });
      await prisma.user.deleteMany({ where });
      await prisma.pm.deleteMany({ where });
      await prisma.workspace.deleteMany({ where: { id: { in: workspaces } } });
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const http = (method: 'get' | 'post' | 'patch', path: string, token: string) =>
    request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);

  async function tool(name: string, args: Record<string, unknown> = {}) {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    seen.push(result.content[0].text);
    return { isError: result.isError === true, data: JSON.parse(result.content[0].text) as Record<string, any> };
  }

  it('answers 403 to a USER on every /pm/ai-tasks route', async () => {
    await http('get', '/pm/ai-tasks/summary', tokens.user).expect(403);
    await http('get', '/pm/ai-tasks', tokens.user).expect(403);
    await http('post', '/pm/ai-tasks/x/requeue', tokens.user).expect(403);
    await http('post', '/pm/ai-tasks/x/cancel', tokens.user).expect(403);
  });

  it('cancel, requeue, failure notice, trainee status and no trainee name in MCP results', async () => {
    const intake = (await http('post', '/assessment/intake', tokens.user).send(form).expect(200)).body as { id: string };
    await http('patch', `/assessment/intakes/${intake.id}/configuration`, tokens.a1).send(configuration).expect(200);
    const question = () => http('post', `/assessment/intakes/${intake.id}/question-set`, tokens.user);
    const summary = async () => (await http('get', '/pm/ai-tasks/summary', tokens.a1).expect(200)).body;
    const task = await prisma.aiTask.findFirstOrThrow({ where: { workspaceId: wsA } });

    expect(await summary()).toEqual({ waiting: 1, inProgress: 0, failed: 0 });
    const listed = (await http('get', '/pm/ai-tasks', tokens.a2).expect(200)).body as Record<string, unknown>[];
    expect(listed).toEqual([expect.objectContaining({
      id: task.id, kind: 'QUESTION_SET', status: 'QUEUED', attempts: 0, claimedBy: null, label: `Skill Assessment question set for ${NAME}`,
    })]);

    // Another workspace sees nothing and changes nothing.
    expect((await http('get', '/pm/ai-tasks', tokens.b).expect(200)).body).toEqual([]);
    expect((await http('get', '/pm/ai-tasks/summary', tokens.b).expect(200)).body).toEqual({ waiting: 0, inProgress: 0, failed: 0 });
    await http('post', `/pm/ai-tasks/${task.id}/cancel`, tokens.b).expect(404);
    await http('post', `/pm/ai-tasks/${task.id}/requeue`, tokens.b).expect(404);
    expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('QUEUED');

    // Cancel a QUEUED task: the trainee waits for the PM. A second cancel and a requeue of an open task are conflicts.
    await http('post', `/pm/ai-tasks/${task.id}/cancel`, tokens.a2).expect(201);
    await http('post', `/pm/ai-tasks/${task.id}/cancel`, tokens.a2).expect(409);
    // A cancelled task is on the Finished tab, not on the Open one (the default).
    expect((await http('get', '/pm/ai-tasks', tokens.a2).expect(200)).body).toEqual([]);
    expect((await http('get', '/pm/ai-tasks?group=open', tokens.a2).expect(200)).body).toEqual([]);
    const finished = (await http('get', '/pm/ai-tasks?group=finished', tokens.a2).expect(200)).body as { id: string; status: string }[];
    expect(finished.map((item) => [item.id, item.status])).toEqual([[task.id, 'CANCELLED']]);
    await http('get', '/pm/ai-tasks?group=nope', tokens.a2).expect(400);
    await http('get', '/pm/ai-tasks?group=open&status=DONE', tokens.a2).expect(400);
    expect((await http('get', '/pm/ai-tasks?group=finished', tokens.b).expect(200)).body).toEqual([]);
    expect((await question().expect(200)).body).toEqual({ status: 'WAITING_FOR_PM' });
    expect(await prisma.aiTask.count({ where: { workspaceId: wsA } })).toBe(1);
    await http('post', `/pm/ai-tasks/${task.id}/requeue`, tokens.a2).expect(201);
    await http('post', `/pm/ai-tasks/${task.id}/requeue`, tokens.a2).expect(409);
    expect((await question().expect(200)).body).toEqual({ status: 'PREPARING' });
    // A QUEUED task that waited 11 minutes says so; a fresh one does not.
    const waiting = async () => ((await http('get', '/pm/ai-tasks', tokens.a2).expect(200)).body as { waitingLong: boolean }[])[0]?.waitingLong;
    expect(await waiting()).toBe(false);
    await prisma.aiTask.update({ where: { id: task.id }, data: { updatedAt: new Date(Date.now() - 11 * 60_000) } });
    expect(await waiting()).toBe(true);
    await prisma.aiTask.update({ where: { id: task.id }, data: { updatedAt: new Date() } });

    // The agent claims it and sends three invalid sets: the task FAILS.
    expect((await tool('list_ai_tasks')).isError).toBe(false);
    expect((await tool('claim_ai_task', { taskId: task.id })).isError).toBe(false);
    expect(await summary()).toEqual({ waiting: 0, inProgress: 1, failed: 0 });
    expect((await http('get', '/pm/ai-tasks', tokens.a1).expect(200)).body[0]).toMatchObject({ status: 'CLAIMED', claimedBy: pmA1 });
    const context = await tool('get_task_context', { taskId: task.id });
    expect(context.isError).toBe(false);
    for (let attempt = 1; attempt <= 3; attempt++) {
      const saved = await tool('save_task_result', { taskId: task.id, result: { questions: [] } });
      expect(saved).toMatchObject({ isError: true, data: { code: 'validation_failed' } });
    }
    expect(await summary()).toEqual({ waiting: 0, inProgress: 0, failed: 1 });
    expect((await http('get', '/pm/ai-tasks', tokens.a1).expect(200)).body[0]).toMatchObject({ status: 'FAILED', attempts: 3 });
    expect((await question().expect(200)).body).toEqual({ status: 'WAITING_FOR_PM' });

    // Every PM of the workspace is told, nobody else.
    const notices = await prisma.notification.findMany({ where: { title: 'AI task failed', workspaceId: { in: [wsA, wsB] } }, select: { pmId: true, message: true, link: true, workspaceId: true } });
    expect(notices.map((notice) => notice.pmId).toSorted((a, b) => String(a).localeCompare(String(b)))).toEqual([pmA1, pmA2].toSorted());
    for (const notice of notices) {
      expect(notice).toMatchObject({ workspaceId: wsA, link: '/pm/ai-tasks' });
      expect(notice.message).toBe(`An AI task failed: Skill Assessment question set for ${NAME}. Open AI tasks to retry it.`);
    }

    // Retry: QUEUED again, and the trainee goes back to PREPARING.
    await http('post', `/pm/ai-tasks/${task.id}/requeue`, tokens.a2).expect(201);
    expect(await summary()).toEqual({ waiting: 1, inProgress: 0, failed: 0 });
    expect((await question().expect(200)).body).toEqual({ status: 'PREPARING' });

    // The trainee's name never appeared in anything the agent received.
    expect(seen.length).toBeGreaterThan(0);
    for (const text of seen) {
      expect(text).not.toContain('Rina');
      expect(text).not.toContain('Zebrowski');
      expect(text).not.toContain(userId);
    }
  });
  it('labels many tasks with a fixed number of queries: it does not grow with the number of tasks', async () => {
    const make = async (count: number, offset: number) => {
      const tasks = [];
      for (let i = 0; i < count; i++) {
        const version = await prisma.expertiseVersion.create({
          data: { workspaceId: wsA, userId, version: 1000 + offset + i, joiningRole: 'Backend', experience: 'Beginner', confidence: 'Confident', improvements: [], goals: 'g' },
        });
        tasks.push(await prisma.aiTask.create({ data: { workspaceId: wsA, kind: 'QUESTION_SET', targetId: version.id, status: 'FAILED' } }));
      }
      return tasks;
    };
    const countQueries = async (tasks: Awaited<ReturnType<typeof make>>) => {
      let calls = 0;
      const wrap = (target: object): object =>
        new Proxy(target, {
          get: (obj, key) => {
            const value = Reflect.get(obj, key) as unknown;
            if (typeof value === 'function') {
              return (...args: unknown[]) => {
                calls++;
                return (value as (...a: unknown[]) => unknown).apply(obj, args);
              };
            }
            return value && typeof value === 'object' ? wrap(value) : value;
          },
        });
      const labels = await prisma.$transaction((tx) => aiTasks.labelsFor(tasks, wrap(tx) as typeof tx));
      return { calls, labels };
    };
    const few = await countQueries(await make(2, 0));
    const many = await countQueries(await make(12, 10));
    expect(few.calls).toBe(1);
    expect(many.calls).toBe(few.calls);
    expect(many.labels.size).toBe(12);
    expect([...many.labels.values()].every((label) => label.includes(NAME))).toBe(true);
  });

  it('a removed kind (LESSON_QUIZ) cannot be retried, listed or claimed', async () => {
    const cancelled = await prisma.aiTask.create({ data: { workspaceId: wsA, kind: 'LESSON_QUIZ', targetId: `lq-cancelled-${run}`, status: 'CANCELLED' } });
    const queued = await prisma.aiTask.create({ data: { workspaceId: wsA, kind: 'LESSON_QUIZ', targetId: `lq-queued-${run}`, status: 'QUEUED' } });

    const refused = await http('post', `/pm/ai-tasks/${cancelled.id}/requeue`, tokens.a2).expect(409);
    expect(refused.body.message).toBe('This kind of task is no longer used.');
    expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: cancelled.id } })).status).toBe('CANCELLED');
    expect(await prisma.aiTaskEvent.count({ where: { taskId: cancelled.id, action: 'REQUEUED' } })).toBe(0);

    const listed = await tool('list_ai_tasks');
    expect(listed.isError).toBe(false);
    expect(JSON.stringify(listed.data)).not.toContain(queued.id);
    expect(JSON.stringify(listed.data)).not.toContain('LESSON_QUIZ');

    const claimed = await tool('claim_ai_task', { taskId: queued.id });
    expect(claimed).toMatchObject({ isError: true, data: { code: 'unsupported_kind' } });
    expect(await prisma.aiTask.findUniqueOrThrow({ where: { id: queued.id } })).toMatchObject({ status: 'QUEUED', claimedByPmId: null });

    const rows = (await http('get', '/pm/ai-tasks?group=finished', tokens.a1).expect(200)).body as { id: string; requeueable: boolean }[];
    expect(rows.find((row) => row.id === cancelled.id)?.requeueable).toBe(false);
  });
});
