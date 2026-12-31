/**
 * MCP pilot: PM tokens over HTTP and the AI task schema, against a REAL PostgreSQL database.
 *
 * NOT RUN BY DEFAULT. Same rules as the other e2e specs: TEST_DATABASE_URL must name a database containing "test"
 * and E2E_CONFIRM_TEST_DB must be "yes". It creates its own workspaces and removes them at the end.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { hashMcpToken } from '../../src/modules/mcp-tokens/mcp-token.js';
import { McpTokensModule } from '../../src/modules/mcp-tokens/mcp-tokens.module.js';
import { McpTokensService } from '../../src/modules/mcp-tokens/mcp-tokens.service.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('MCP e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('MCP tokens and AI task schema against PostgreSQL', () => {
  const run = randomUUID();
  const pmA = `PM-A-${run}`;
  const pmB = `PM-B-${run}`;
  const pmC = `PM-C-${run}`;
  const userId = `BS-${run}`;
  let wsOne: string;
  let wsTwo: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let tokens: McpTokensService;
  let jwtA: string;
  let jwtB: string;
  let jwtC: string;
  let jwtUser: string;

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
    wsOne = (await prisma.workspace.create({ data: { name: 'MCP e2e one', slug: `mcp-one-${run}` } })).id;
    wsTwo = (await prisma.workspace.create({ data: { name: 'MCP e2e two', slug: `mcp-two-${run}` } })).id;
    await prisma.pm.createMany({
      data: [
        { pmId: pmA, workspaceId: wsOne },
        { pmId: pmB, workspaceId: wsOne },
        { pmId: pmC, workspaceId: wsTwo },
      ].map((pm) => ({ ...pm, name: pm.pmId, email: `${pm.pmId}@example.test` })),
    });
    await prisma.user.create({
      data: {
        userId, workspaceId: wsOne, pmId: pmA, name: userId, email: `${userId}@example.test`,
        resource: 'TRAINEE', position: 'BACKEND', attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-01-01'), mustChangePassword: false,
      },
    });
    const jwt = new JwtService();
    const sign = async (owner: { pmId: string } | { userId: string }, workspaceId: string) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId, tokenHash: randomUUID(), device: 'MCP e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'pmId' in owner ? owner.pmId : owner.userId, sid: session.id }, { secret });
    };
    [jwtA, jwtB, jwtC, jwtUser] = await Promise.all([
      sign({ pmId: pmA }, wsOne), sign({ pmId: pmB }, wsOne), sign({ pmId: pmC }, wsTwo), sign({ userId }, wsOne),
    ]);
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, McpTokensModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
    tokens = module.get(McpTokensService);
  }, 30_000);

  afterAll(async () => {
    try {
      const workspaces = [wsOne, wsTwo].filter(Boolean);
      await prisma.aiTaskEvent.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.aiTask.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.mcpToken.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.session.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.user.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.pm.deleteMany({ where: { workspaceId: { in: workspaces } } });
      await prisma.workspace.deleteMany({ where: { id: { in: workspaces } } });
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const http = (method: 'get' | 'post' | 'delete', path: string, jwt?: string) => {
    const call = request(app.getHttpServer())[method](`/mcp-tokens${path}`);
    return jwt ? call.set('Authorization', `Bearer ${jwt}`) : call;
  };

  it('create returns the plaintext once and the database holds only the hash', async () => {
    const created = await http('post', '', jwtA).send({ name: 'laptop', expiresInDays: 7 }).expect(201);
    const plaintext: string = created.body.token;
    expect(plaintext).toMatch(/^bs23mcp_[A-Za-z0-9_-]{43}$/);
    expect(created.body).toMatchObject({ name: 'laptop', status: 'active', tokenPrefix: plaintext.slice(0, 12) });

    const stored = await prisma.mcpToken.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(stored.tokenHash).toBe(hashMcpToken(plaintext));
    expect(stored.pmId).toBe(pmA);
    expect(stored.workspaceId).toBe(wsOne);
    expect(JSON.stringify(stored)).not.toContain(plaintext);
    expect(stored.tokenPrefix).toBe(plaintext.slice(0, 12));

    const list = await http('get', '', jwtA).expect(200);
    const text = JSON.stringify(list.body);
    expect(text).not.toContain(plaintext);
    expect(text).not.toContain(stored.tokenHash);
    expect(text).not.toMatch(/tokenHash|"token"/);
    expect(list.body).toEqual([expect.objectContaining({ id: created.body.id, name: 'laptop', status: 'active' })]);
    expect(list.body[0]).not.toHaveProperty('token');
  });

  it('rejects bad input and requires a sign-in', async () => {
    await http('post', '', jwtA).send({ name: '', expiresInDays: 7 }).expect(400);
    await http('post', '', jwtA).send({ name: 'x', expiresInDays: 31 }).expect(400);
    await http('post', '', jwtA).send({ name: 'x', expiresInDays: 0 }).expect(400);
    await http('get', '').expect(401);
  });

  it('keeps tokens private: another PM, and a PM of another workspace, cannot list or revoke them', async () => {
    const created = await http('post', '', jwtA).send({ name: 'private' }).expect(201);
    const id: string = created.body.id;

    for (const jwt of [jwtB, jwtC]) {
      const list = await http('get', '', jwt).expect(200);
      expect(list.body.map((item: { id: string }) => item.id)).not.toContain(id);
      await http('delete', `/${id}`, jwt).expect(404);
    }
    const stillActive = await prisma.mcpToken.findUniqueOrThrow({ where: { id } });
    expect(stillActive.revokedAt).toBeNull();

    const revoked = await http('delete', `/${id}`, jwtA).expect(200);
    expect(revoked.body).toMatchObject({ id, status: 'revoked' });
    expect(await prisma.mcpToken.count({ where: { id } })).toBe(0);
    await http('delete', `/${id}`, jwtA).expect(404);
    await http('delete', `/${randomUUID()}`, jwtA).expect(404);
  });

  it('deletes the caller\'s expired tokens when they list or create, and only theirs', async () => {
    const mine = await http('post', '', jwtA).send({ name: 'old one' }).expect(201);
    const theirs = await http('post', '', jwtC).send({ name: 'old other' }).expect(201);
    const past = { expiresAt: new Date(Date.now() - 1000) };
    await prisma.mcpToken.updateMany({ where: { id: { in: [mine.body.id, theirs.body.id] } }, data: past });
    const list = await http('get', '', jwtA).expect(200);
    expect(list.body.map((item: { id: string }) => item.id)).not.toContain(mine.body.id);
    expect(await prisma.mcpToken.count({ where: { id: mine.body.id } })).toBe(0);
    expect(await prisma.mcpToken.count({ where: { id: theirs.body.id } })).toBe(1);
    const fresh = await http('post', '', jwtC).send({ name: 'new' }).expect(201);
    expect(await prisma.mcpToken.count({ where: { id: theirs.body.id } })).toBe(0);
    await http('delete', `/${fresh.body.id}`, jwtC).expect(200);
  });

  it('deletes tokens revoked by the old code when the caller lists or creates, keeps active tokens, and leaves another PM\'s revoked row', async () => {
    const mineList = await http('post', '', jwtA).send({ name: 'old revoked (list)' }).expect(201);
    const mineCreate = await http('post', '', jwtC).send({ name: 'old revoked (create)' }).expect(201);
    const active = await http('post', '', jwtA).send({ name: 'still active' }).expect(201);
    const theirs = await http('post', '', jwtB).send({ name: 'other pm revoked' }).expect(201);
    const revoked = { revokedAt: new Date(Date.now() - 86_400_000) };
    await prisma.mcpToken.updateMany({ where: { id: { in: [mineList.body.id, mineCreate.body.id, theirs.body.id] } }, data: revoked });
    expect((await prisma.mcpToken.findUniqueOrThrow({ where: { id: mineList.body.id } })).expiresAt.getTime()).toBeGreaterThan(Date.now());

    const list = await http('get', '', jwtA).expect(200);
    const ids = list.body.map((item: { id: string }) => item.id);
    expect(ids).not.toContain(mineList.body.id);
    expect(ids).toContain(active.body.id);
    expect(await prisma.mcpToken.count({ where: { id: mineList.body.id } })).toBe(0);
    expect(await prisma.mcpToken.count({ where: { id: active.body.id } })).toBe(1);
    expect(await prisma.mcpToken.count({ where: { id: theirs.body.id } })).toBe(1);
    expect(await prisma.mcpToken.count({ where: { id: mineCreate.body.id } })).toBe(1);

    const fresh = await http('post', '', jwtC).send({ name: 'new' }).expect(201);
    expect(await prisma.mcpToken.count({ where: { id: mineCreate.body.id } })).toBe(0);
    expect(await prisma.mcpToken.count({ where: { id: theirs.body.id } })).toBe(1);

    await http('delete', `/${fresh.body.id}`, jwtC).expect(200);
    await http('delete', `/${active.body.id}`, jwtA).expect(200);
    await prisma.mcpToken.deleteMany({ where: { id: theirs.body.id } });
  });

  it('answers 403 to a USER-role JWT on every route', async () => {
    await http('get', '', jwtUser).expect(403);
    await http('post', '', jwtUser).send({ name: 'x' }).expect(403);
    await http('delete', `/${randomUUID()}`, jwtUser).expect(403);
  });

  it('allows five active tokens per PM and refuses the sixth; a revoked one frees a place', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 5; index++) {
      const response = await http('post', '', jwtB).send({ name: `t${index}` }).expect(201);
      ids.push(response.body.id);
    }
    await http('post', '', jwtB).send({ name: 'sixth' }).expect(409);
    await http('delete', `/${ids[0]}`, jwtB).expect(200);
    await http('post', '', jwtB).send({ name: 'again' }).expect(201);
  });

  it('keeps the limit when a PM creates tokens at the same moment', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) => http('post', '', jwtC).send({ name: `race${index}` })),
    );
    expect(results.filter((response) => response.status === 201)).toHaveLength(5);
    expect(results.filter((response) => response.status === 409)).toHaveLength(3);
  });

  it('authenticate accepts a live token, writes lastUsedAt once a minute, and refuses revoked, expired and moved PMs', async () => {
    const created = await tokens.create({ sub: pmA, sid: 's', workspaceId: wsOne, role: 'PM' }, { name: 'auth' });
    expect(await tokens.authenticate(created.token)).toEqual({ tokenId: created.id, pmId: pmA, workspaceId: wsOne });

    const first = await prisma.mcpToken.findUniqueOrThrow({ where: { id: created.id } });
    expect(first.lastUsedAt).toBeInstanceOf(Date);
    await tokens.authenticate(created.token);
    const second = await prisma.mcpToken.findUniqueOrThrow({ where: { id: created.id } });
    expect(second.lastUsedAt?.getTime()).toBe(first.lastUsedAt?.getTime());

    await prisma.mcpToken.update({ where: { id: created.id }, data: { lastUsedAt: new Date(Date.now() - 120_000) } });
    await tokens.authenticate(created.token);
    const third = await prisma.mcpToken.findUniqueOrThrow({ where: { id: created.id } });
    expect(third.lastUsedAt!.getTime()).toBeGreaterThan(Date.now() - 10_000);

    expect(await tokens.authenticate('bs23mcp_' + 'A'.repeat(43))).toBeNull();

    await prisma.mcpToken.update({ where: { id: created.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await tokens.authenticate(created.token)).toBeNull();
    await prisma.mcpToken.update({ where: { id: created.id }, data: { expiresAt: new Date(Date.now() + 100_000) } });
    expect(await tokens.authenticate(created.token)).not.toBeNull();

    await prisma.pm.update({ where: { pmId: pmA }, data: { workspaceId: wsTwo } });
    try {
      expect(await tokens.authenticate(created.token)).toBeNull();
    } finally {
      await prisma.pm.update({ where: { pmId: pmA }, data: { workspaceId: wsOne } });
    }

    await tokens.revoke({ sub: pmA, sid: 's', workspaceId: wsOne, role: 'PM' }, created.id);
    expect(await tokens.authenticate(created.token)).toBeNull();
  });

  describe('AiTask partial unique index', () => {
    const target = () => ({ workspaceId: wsOne, kind: 'QUESTION_SET' as const, targetId: `target-${randomUUID()}` });

    it('has the hand-written index in the database', async () => {
      const rows = await prisma.$queryRaw<{ indexdef: string }[]>`
        SELECT indexdef FROM pg_indexes WHERE indexname = 'AiTask_one_active_per_target_key'`;
      expect(rows).toHaveLength(1);
      expect(rows[0].indexdef).toMatch(/UNIQUE/);
      expect(rows[0].indexdef).toMatch(/WHERE/);
    });

    it('refuses a second QUEUED or CLAIMED task for the same target and allows one after DONE', async () => {
      const where = target();
      const first = await prisma.aiTask.create({ data: where });
      await expect(prisma.aiTask.create({ data: where })).rejects.toMatchObject({ code: 'P2002' });

      await prisma.aiTask.update({ where: { id: first.id }, data: { status: 'CLAIMED', claimedByPmId: pmA, claimedAt: new Date() } });
      await expect(prisma.aiTask.create({ data: where })).rejects.toMatchObject({ code: 'P2002' });

      await prisma.aiTask.update({ where: { id: first.id }, data: { status: 'DONE', completedAt: new Date() } });
      const second = await prisma.aiTask.create({ data: where });
      expect(second.status).toBe('QUEUED');
      await expect(prisma.aiTask.create({ data: where })).rejects.toMatchObject({ code: 'P2002' });
    });

    it('allows a new task after FAILED or CANCELLED, and the same target in another workspace or kind', async () => {
      const where = target();
      for (const status of ['FAILED', 'CANCELLED'] as const) {
        const task = await prisma.aiTask.create({ data: where });
        await prisma.aiTask.update({ where: { id: task.id }, data: { status } });
      }
      await prisma.aiTask.create({ data: where });
      await prisma.aiTask.create({ data: { ...where, workspaceId: wsTwo } });
    });

    it('stores events against a task', async () => {
      const task = await prisma.aiTask.create({ data: target() });
      await prisma.aiTaskEvent.create({ data: { workspaceId: wsOne, taskId: task.id, action: 'CREATED', detail: { attempts: 0 } } });
      const events = await prisma.aiTaskEvent.findMany({ where: { taskId: task.id }, orderBy: { createdAt: 'asc' } });
      expect(events).toEqual([expect.objectContaining({ action: 'CREATED', detail: { attempts: 0 } })]);
    });
  });
});
