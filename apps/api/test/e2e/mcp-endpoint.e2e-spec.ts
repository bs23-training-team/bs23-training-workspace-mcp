/**
 * MCP endpoint and AI task service, over Streamable HTTP with the real MCP client and a REAL PostgreSQL database.
 * A FAKE QUESTION_SET handler is registered here only; production code registers none yet.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AiTaskHandlerRegistry } from '../../src/modules/ai-tasks/ai-task-handler.registry.js';
import { AiTaskService, AI_TASK_LEASE_MS } from '../../src/modules/ai-tasks/ai-task.service.js';
import { AiTaskRejection } from '../../src/modules/ai-tasks/ai-task.types.js';
import { McpModule } from '../../src/modules/mcp/mcp.module.js';
import { McpTokensService } from '../../src/modules/mcp-tokens/mcp-tokens.service.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('MCP e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

type ToolResult = { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: Record<string, unknown> };

describe.skipIf(!url)('MCP endpoint and AI tasks against PostgreSQL', () => {
  const run = randomUUID();
  const pmA1 = `PM-A1-${run}`;
  const pmA2 = `PM-A2-${run}`;
  const pmB = `PM-B-${run}`;
  let wsA: string;
  let wsB: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let tasks: AiTaskService;
  let mcpUrl: URL;
  let port: number;
  let tokenA1: string;
  let tokenA2: string;
  let tokenB: string;
  let tokenA1Id: string;
  let appJwt: string;
  const clients: Client[] = [];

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
    wsA = (await prisma.workspace.create({ data: { name: 'MCP ep A', slug: `mcp-ep-a-${run}` } })).id;
    wsB = (await prisma.workspace.create({ data: { name: 'MCP ep B', slug: `mcp-ep-b-${run}` } })).id;
    await prisma.pm.createMany({
      data: [
        { pmId: pmA1, workspaceId: wsA },
        { pmId: pmA2, workspaceId: wsA },
        { pmId: pmB, workspaceId: wsB },
      ].map((pm) => ({ ...pm, name: pm.pmId, email: `${pm.pmId}@example.test` })),
    });
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, McpModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();

    // The fake handler. Production code registers none in this PR.
    module.get(AiTaskHandlerRegistry).register({
      kind: 'QUESTION_SET',
      summary: () => 'Fake question set',
      getContext: async (task) => ({ instructions: 'Write two questions.', targetId: task.targetId }),
      save: async (task, result, tx) => {
        // A write before the check: it must be rolled back when the result is rejected.
        await tx.aiTaskEvent.create({
          data: { workspaceId: task.workspaceId, taskId: task.id, action: 'CONTEXT_READ', detail: { marker: 'handler-write' } },
        });
        if ((result as { boom?: unknown }).boom === true) throw new Error('secret database detail 12345');
        const questions = (result as { questions?: unknown }).questions;
        if (!Array.isArray(questions) || questions.length !== 2) {
          throw new AiTaskRejection('validation_failed', 'The question set is incomplete.');
        }
        return { questionCount: questions.length };
      },
    });
    tasks = module.get(AiTaskService);

    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
    mcpUrl = new URL(`http://localhost:${port}/mcp`);

    const tokens = module.get(McpTokensService);
    const make = async (pmId: string, workspaceId: string) =>
      tokens.create({ sub: pmId, sid: 's', workspaceId, role: 'PM' }, { name: 'e2e' });
    const [a1, a2, b] = await Promise.all([make(pmA1, wsA), make(pmA2, wsA), make(pmB, wsB)]);
    [tokenA1, tokenA2, tokenB, tokenA1Id] = [a1.token, a2.token, b.token, a1.id];

    const session = await prisma.session.create({
      data: { pmId: pmA1, workspaceId: wsA, tokenHash: randomUUID(), device: 'MCP e2e', expiresAt: new Date(Date.now() + 600_000) },
    });
    appJwt = new JwtService().sign({ sub: pmA1, sid: session.id }, { secret });
  }, 30_000);

  afterAll(async () => {
    try {
      await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
      const workspaces = [wsA, wsB].filter(Boolean);
      await prisma.aiTaskEvent.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.aiTask.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.mcpToken.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.session.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.notification.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.pm.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.workspace.deleteMany({ where: { id: { in: workspaces } } });
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  async function connect(token: string) {
    const client = new Client({ name: 'e2e', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    clients.push(client);
    return client;
  }

  async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    const data = JSON.parse(result.content[0].text) as Record<string, unknown>;
    return { isError: result.isError === true, data, result };
  }

  const newTask = async (workspaceId = wsA) =>
    (await tasks.enqueue(workspaceId, 'QUESTION_SET', `target-${randomUUID()}`)).task;
  const isMarker = (event: { detail: unknown }) => JSON.stringify(event.detail ?? null).includes('handler-write');
  const auditOf = async (taskId: string) =>
    (await prisma.aiTaskEvent.findMany({ where: { taskId }, orderBy: { createdAt: 'asc' } })).filter((event) => !isMarker(event));
  const events = async (taskId: string) => (await auditOf(taskId)).map((event) => event.action);

  const rawPost = (headers: Record<string, string>, body = '{}') =>
    new Promise<{ status: number; headers: Record<string, unknown> }>((resolve, reject) => {
      const req = httpRequest(
        { host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } },
        (res) => { res.resume(); resolve({ status: res.statusCode ?? 0, headers: res.headers }); },
      );
      req.on('error', reject);
      req.end(body);
    });

  it('lists the four tools', async () => {
    const client = await connect(tokenA1);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(['claim_ai_task', 'get_task_context', 'list_ai_tasks', 'save_task_result']);
  });

  it('happy path: list, claim, context, save, and the audit trail', async () => {
    const task = await newTask();
    const client = await connect(tokenA1);

    const listed = await call(client, 'list_ai_tasks');
    expect(listed.isError).toBe(false);
    expect(listed.data.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: task.id, kind: 'QUESTION_SET', status: 'QUEUED', attempts: 0, claimedByMe: false, summary: 'Fake question set' }),
      ]),
    );

    const early = await call(client, 'get_task_context', { taskId: task.id });
    expect(early).toMatchObject({ isError: true, data: { code: 'not_claimed_by_you' } });

    const claimed = await call(client, 'claim_ai_task', { taskId: task.id });
    expect(claimed.isError).toBe(false);
    expect(claimed.data).toMatchObject({ taskId: task.id, status: 'CLAIMED' });
    const lease = new Date(claimed.data.leaseExpiresAt as string).getTime() - new Date(claimed.data.claimedAt as string).getTime();
    expect(lease).toBe(AI_TASK_LEASE_MS);

    const mine = await call(client, 'list_ai_tasks', { status: 'CLAIMED' });
    expect(mine.data.tasks).toEqual(expect.arrayContaining([expect.objectContaining({ id: task.id, claimedByMe: true })]));

    const context = await call(client, 'get_task_context', { taskId: task.id });
    expect(context.data).toMatchObject({ taskId: task.id, kind: 'QUESTION_SET', context: { instructions: 'Write two questions.', targetId: task.targetId } });

    const saved = await call(client, 'save_task_result', { taskId: task.id, result: { questions: ['a', 'b'] } });
    expect(saved).toMatchObject({ isError: false, data: { taskId: task.id, status: 'DONE', questionCount: 2 } });

    const again = await call(client, 'save_task_result', { taskId: task.id, result: { questions: ['a', 'b'] } });
    expect(again).toMatchObject({ isError: true, data: { code: 'already_completed' } });

    const row = await prisma.aiTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(row).toMatchObject({ status: 'DONE', claimedByPmId: pmA1, attempts: 0 });
    expect(row.completedAt).toBeInstanceOf(Date);
    const audit = await auditOf(task.id);
    expect(audit.map((event) => event.action)).toEqual(['CREATED', 'CLAIMED', 'CONTEXT_READ', 'SAVED']);
    expect(audit.find((event) => event.action === 'CLAIMED')).toMatchObject({ pmId: pmA1, tokenId: tokenA1Id });
  });

  it('two parallel claims: exactly one wins', async () => {
    const task = await newTask();
    const [one, two] = await Promise.all([connect(tokenA1), connect(tokenA2)]);
    const results = await Promise.all([call(one, 'claim_ai_task', { taskId: task.id }), call(two, 'claim_ai_task', { taskId: task.id })]);
    expect(results.filter((result) => !result.isError)).toHaveLength(1);
    const lost = results.find((result) => result.isError);
    expect(lost?.data.code).toBe('already_claimed');
    const row = await prisma.aiTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.attempts).toBe(0);
    expect([pmA1, pmA2]).toContain(row.claimedByPmId);
    expect(await events(task.id)).toEqual(['CREATED', 'CLAIMED']);
  });

  it('an expired lease can be claimed by another PM of the same workspace', async () => {
    const task = await newTask();
    const one = await connect(tokenA1);
    const two = await connect(tokenA2);
    await call(one, 'claim_ai_task', { taskId: task.id });
    expect(await call(two, 'claim_ai_task', { taskId: task.id })).toMatchObject({ isError: true, data: { code: 'already_claimed' } });

    await prisma.aiTask.update({ where: { id: task.id }, data: { claimedAt: new Date(Date.now() - AI_TASK_LEASE_MS - 60_000) } });

    const queued = await call(two, 'list_ai_tasks');
    expect(queued.data.tasks).toEqual(expect.arrayContaining([expect.objectContaining({ id: task.id, status: 'CLAIMED' })]));
    expect(await call(one, 'get_task_context', { taskId: task.id })).toMatchObject({ isError: true, data: { code: 'not_claimed_by_you' } });

    const taken = await call(two, 'claim_ai_task', { taskId: task.id });
    expect(taken.isError).toBe(false);
    expect(await prisma.aiTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ claimedByPmId: pmA2, attempts: 0 });
    expect(await call(one, 'save_task_result', { taskId: task.id, result: { questions: ['a', 'b'] } })).toMatchObject({
      isError: true, data: { code: 'not_claimed_by_you' },
    });
    expect(await call(two, 'save_task_result', { taskId: task.id, result: { questions: ['a', 'b'] } })).toMatchObject({ isError: false });
    expect(await events(task.id)).toEqual(['CREATED', 'CLAIMED', 'RECLAIMED', 'SAVED']);
  });

  it('an invalid result comes back as isError, counts rejected saves only, rolls the save back and FAILS the task on the 3rd', async () => {
    const task = await newTask();
    const client = await connect(tokenA1);
    await call(client, 'claim_ai_task', { taskId: task.id });
    expect((await prisma.aiTask.findUniqueOrThrow({ where: { id: task.id } })).attempts).toBe(0);

    const first = await call(client, 'save_task_result', { taskId: task.id, result: { questions: [] } });
    expect(first.isError).toBe(true);
    expect(first.result.isError).toBe(true);
    expect(first.result.structuredContent).toEqual({ code: 'validation_failed', message: 'The question set is incomplete.', taskFailed: false });
    let row = await prisma.aiTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(row).toMatchObject({ status: 'CLAIMED', attempts: 1, lastError: 'validation_failed: The question set is incomplete.' });

    const second = await call(client, 'save_task_result', { taskId: task.id, result: { questions: [1] } });
    expect(second.data).toMatchObject({ code: 'validation_failed', taskFailed: false });
    row = await prisma.aiTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(row).toMatchObject({ status: 'CLAIMED', attempts: 2 });

    const third = await call(client, 'save_task_result', { taskId: task.id, result: { questions: [1, 2, 3] } });
    expect(third.data).toMatchObject({ code: 'validation_failed', taskFailed: true });
    row = await prisma.aiTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(row).toMatchObject({ status: 'FAILED', attempts: 3 });

    expect(await call(client, 'save_task_result', { taskId: task.id, result: { questions: ['a', 'b'] } })).toMatchObject({
      isError: true, data: { code: 'not_claimed_by_you' },
    });
    expect(await call(client, 'claim_ai_task', { taskId: task.id })).toMatchObject({ isError: true, data: { code: 'not_claimable' } });

    const all = await prisma.aiTaskEvent.findMany({ where: { taskId: task.id }, orderBy: { createdAt: 'asc' } });
    expect(all.map((event) => event.action)).toEqual(['CREATED', 'CLAIMED', 'REJECTED', 'REJECTED', 'FAILED']);
    expect(all.some(isMarker)).toBe(false);

    const requeued = await tasks.requeue({ workspaceId: wsA, pmId: pmA1 }, task.id);
    expect(requeued).toMatchObject({ ok: true, value: { status: 'QUEUED', attempts: 0, lastError: null } });
    expect(await call(client, 'claim_ai_task', { taskId: task.id })).toMatchObject({ isError: false });
  });

  it('a handler that throws a plain Error gives the agent internal_error without the original text, and is logged', async () => {
    const task = await newTask();
    const client = await connect(tokenA1);
    await call(client, 'claim_ai_task', { taskId: task.id });
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const outcome = await call(client, 'save_task_result', { taskId: task.id, result: { boom: true } });
      expect(outcome.isError).toBe(true);
      expect(outcome.result.structuredContent).toEqual({ code: 'internal_error', message: 'Server error. Try again later.' });
      expect(JSON.stringify(outcome.result)).not.toContain('secret database detail');
      expect(log).toHaveBeenCalledTimes(1);
      const logged = String(log.mock.calls[0][0]);
      expect(logged).toContain('save_task_result');
      expect(logged).toContain(task.id);
      expect(logged).toContain('secret database detail 12345');
    } finally {
      log.mockRestore();
    }
    const row = await prisma.aiTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(row).toMatchObject({ status: 'CLAIMED', attempts: 0 });
    expect(await events(task.id)).toEqual(['CREATED', 'CLAIMED']);
    expect(await call(client, 'save_task_result', { taskId: task.id, result: { questions: ['a', 'b'] } })).toMatchObject({ isError: false });
  });

  it('keeps workspaces apart: a token of workspace B never sees or touches A\'s tasks', async () => {
    const task = await newTask(wsA);
    const own = await newTask(wsB);
    const bClient = await connect(tokenB);

    const listed = await call(bClient, 'list_ai_tasks', { limit: 50 });
    const ids = (listed.data.tasks as { id: string }[]).map((item) => item.id);
    expect(ids).toContain(own.id);
    expect(ids).not.toContain(task.id);
    const everything = await call(bClient, 'list_ai_tasks', { status: 'CLAIMED' });
    expect(JSON.stringify(everything.data)).not.toContain(task.id);

    for (const [name, args] of [
      ['claim_ai_task', { taskId: task.id }],
      ['get_task_context', { taskId: task.id }],
      ['save_task_result', { taskId: task.id, result: { questions: ['a', 'b'] } }],
    ] as const) {
      expect(await call(bClient, name, args)).toMatchObject({ isError: true, data: { code: 'not_found' } });
    }
    expect(await prisma.aiTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ status: 'QUEUED', attempts: 0 });
    expect(await events(task.id)).toEqual(['CREATED']);
  });

  it('refuses bad tool input without touching tasks', async () => {
    const client = await connect(tokenA1);
    for (const args of [{ limit: 51 }, { limit: 0 }, { status: 'NOPE' }]) {
      const outcome = await call(client, 'list_ai_tasks', args).then(
        (result) => result.isError,
        () => true,
      );
      expect(outcome).toBe(true);
    }
  });

  it('answers 403 for a wrong Host before it looks at the token', async () => {
    const valid = await rawPost({ Host: 'evil.example', Authorization: `Bearer ${tokenA1}` });
    expect(valid.status).toBe(403);
    const none = await rawPost({ Host: 'evil.example' });
    expect(none.status).toBe(403);
    expect((await rawPost({ Host: `localhost:${port}` })).status).toBe(401);
  });

  it('answers 401 for a missing, wrong, normal-app, revoked or expired token', async () => {
    const host = { Host: `localhost:${port}` };
    expect((await rawPost(host)).status).toBe(401);
    expect((await rawPost({ ...host, Authorization: 'Bearer nope' })).status).toBe(401);
    expect((await rawPost({ ...host, Authorization: `Basic ${tokenA1}` })).status).toBe(401);
    expect((await rawPost({ ...host, Authorization: `Bearer ${appJwt}` })).status).toBe(401);
    expect((await rawPost({ ...host, Authorization: `Bearer ${tokenA1}` }, '{}')).status).not.toBe(401);

    const tokens = app.get(McpTokensService);
    const revoked = await tokens.create({ sub: pmA1, sid: 's', workspaceId: wsA, role: 'PM' }, { name: 'to revoke' });
    expect((await rawPost({ ...host, Authorization: `Bearer ${revoked.token}` })).status).not.toBe(401);
    await tokens.revoke({ sub: pmA1, sid: 's', workspaceId: wsA, role: 'PM' }, revoked.id);
    expect((await rawPost({ ...host, Authorization: `Bearer ${revoked.token}` })).status).toBe(401);

    const expired = await tokens.create({ sub: pmA1, sid: 's', workspaceId: wsA, role: 'PM' }, { name: 'to expire' });
    await prisma.mcpToken.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await rawPost({ ...host, Authorization: `Bearer ${expired.token}` })).status).toBe(401);
  });

  it('answers 405 with Allow: POST to every other method', async () => {
    for (const method of ['GET', 'DELETE', 'PUT', 'PATCH']) {
      const response = await new Promise<{ status: number; allow: unknown }>((resolve, reject) => {
        const req = httpRequest({ host: '127.0.0.1', port, path: '/mcp', method, headers: { Host: `localhost:${port}` } }, (res) => {
          res.resume();
          resolve({ status: res.statusCode ?? 0, allow: res.headers.allow });
        });
        req.on('error', reject);
        req.end();
      });
      expect(response).toEqual({ status: 405, allow: 'POST' });
    }
  });

  it('an MCP token is not accepted on a normal API route', async () => {
    const { McpTokensModule } = await import('../../src/modules/mcp-tokens/mcp-tokens.module.js');
    expect(McpTokensModule).toBeDefined();
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        { host: '127.0.0.1', port, path: '/mcp-tokens', method: 'GET', headers: { Authorization: `Bearer ${tokenA1}` } },
        (res) => { res.resume(); resolve(res.statusCode ?? 0); },
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(401);
  });
});
