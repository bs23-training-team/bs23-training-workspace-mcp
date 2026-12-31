/**
 * Refresh grace end to end: a refresh whose answer was lost must not sign the person out. REAL PostgreSQL, real HTTP.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { IdentityModule } from '../../src/modules/identity/identity.module.js';
import { hashPassword } from '../../src/modules/identity/password.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';
import { clearAuthRateLimits, uniqueClientIp } from '../support/auth-rate-limit-fixture.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The refresh grace e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

const PASSWORD = `Pw-${randomBytes(6).toString('hex')}-1x`;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describe.skipIf(!url)('refresh grace against PostgreSQL', () => {
  const run = randomUUID().slice(0, 8).toUpperCase();
  const pmId = `PM-${run}`;
  const traineeId = `BS-${run}`;
  let workspaceId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  // Its own client address: the counters are rows of the database, shared by every spec file that runs at the same time.
  const clientIp = uniqueClientIp();

  const post = (path: string, token?: string) => {
    const call = request(app.getHttpServer()).post(path).set('X-Forwarded-For', clientIp);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };
  type Pair = { accessToken: string; refreshToken: string };
  const login = async (): Promise<Pair> => (await post('/auth/login').send({ identifier: traineeId, password: PASSWORD }).expect(200)).body as Pair;
  const refresh = (refreshToken: string) => post('/auth/refresh').send({ refreshToken });
  const sessionOf = async (token: string) => prisma.session.findFirstOrThrow({ where: { userId: traineeId, tokenHash: sha256(token) } });
  const live = () => prisma.session.count({ where: { userId: traineeId, endedAt: null } });
  /** Pretends the last rotation of every session of the trainee happened `ageMs` ago. */
  const ageRotation = (ageMs: number) =>
    prisma.session.updateMany({ where: { userId: traineeId, refreshRotatedAt: { not: null } }, data: { refreshRotatedAt: new Date(Date.now() - ageMs) } });

  beforeAll(async () => {
    const config = new ConfigService({
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
      JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000',
      MAIL_PROVIDER: 'console',
      AUTH_RATE_LIMIT_LOGIN_MAX: '1000',
      AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX: '1000',
      AUTH_RATE_LIMIT_LOGIN_IP_MAX: '1000',
      AUTH_RATE_LIMIT_REFRESH_MAX: '1000',
    });
    prisma = new PrismaService(config);
    workspaceId = (await prisma.workspace.create({ data: { name: 'refresh grace e2e', slug: `rg-${run}` } })).id;
    const passwordHash = await hashPassword(PASSWORD);
    await prisma.pm.create({ data: { pmId, workspaceId, name: pmId, email: `pm-${run}@example.test`.toLowerCase(), emailVerified: true } });
    await prisma.credential.create({ data: { workspaceId, pmId, passwordHash } });
    await prisma.user.create({
      data: {
        userId: traineeId, workspaceId, pmId, name: traineeId, email: `${traineeId}@example.test`.toLowerCase(), emailVerified: true, resource: 'TRAINEE',
        position: 'BACKEND', attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
      },
    });
    await prisma.credential.create({ data: { workspaceId, userId: traineeId, passwordHash } });

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, IdentityModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app, { trustProxy: '1' });
    await app.init();
  }, 30_000);

  beforeEach(async () => {
    await clearAuthRateLimits(prisma, clientIp, [traineeId]);
  });

  afterEach(async () => {
    await prisma.session.deleteMany({ where: { workspaceId } });
  });

  afterAll(async () => {
    try {
      await clearAuthRateLimits(prisma, clientIp, [traineeId]);
      await prisma.notification.deleteMany({ where: { workspaceId } });
      await prisma.authToken.deleteMany({ where: { workspaceId } });
      await prisma.session.deleteMany({ where: { workspaceId } });
      await prisma.credential.deleteMany({ where: { workspaceId } });
      await prisma.user.deleteMany({ where: { workspaceId } });
      await prisma.pm.deleteMany({ where: { workspaceId } });
      await prisma.workspace.delete({ where: { id: workspaceId } });
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  it('stores the previous hash and the rotation time, hashes only', async () => {
    const first = await login();
    const second = (await refresh(first.refreshToken).expect(200)).body as Pair;

    const row = await sessionOf(second.refreshToken);
    expect(row.previousRefreshHash).toBe(sha256(first.refreshToken));
    expect(row.refreshRotatedAt).toBeInstanceOf(Date);
    expect(JSON.stringify(row)).not.toContain(first.refreshToken);
  });

  it('lost response: the previous token inside the window gets a new pair and nothing ends', async () => {
    const first = await login();
    const other = await login();
    await refresh(first.refreshToken).expect(200); // the browser never got this answer

    const retry = await refresh(first.refreshToken);

    expect(retry.status).toBe(200);
    expect(retry.body.refreshToken).not.toBe(first.refreshToken);
    expect(await live()).toBe(2);
    await refresh((retry.body as Pair).refreshToken).expect(200);
    await refresh(other.refreshToken).expect(200);
  });

  it('two identical requests at the same time both succeed and nothing ends; either answer keeps working', async () => {
    for (const keep of [0, 1]) {
      const first = await login();
      const other = await login();

      const answers = await Promise.all([refresh(first.refreshToken), refresh(first.refreshToken)]);

      expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
      expect(await live()).toBe(2);
      await refresh((answers[keep].body as Pair).refreshToken).expect(200);
      await refresh(other.refreshToken).expect(200);
      await prisma.session.deleteMany({ where: { workspaceId } });
    }
  });

  it('a replay after the window is refused and ends every session of the account', async () => {
    const first = await login();
    const other = await login();
    await refresh(first.refreshToken).expect(200);
    await ageRotation(31_000);

    expect((await refresh(first.refreshToken)).status).toBe(401);

    expect(await live()).toBe(0);
    expect((await refresh(other.refreshToken)).status).toBe(401);
  });

  it('a token older than the previous one is refused even inside the window', async () => {
    const first = await login();
    const second = (await refresh(first.refreshToken).expect(200)).body as Pair;
    await refresh(second.refreshToken).expect(200);

    expect((await refresh(first.refreshToken)).status).toBe(401);
    expect(await live()).toBe(0);
  });

  it('a session that was logged out is not revived by its previous token, and other sessions stay', async () => {
    const first = await login();
    const other = await login();
    const second = (await refresh(first.refreshToken).expect(200)).body as Pair;
    await post('/auth/logout', second.accessToken).expect(200);

    expect((await refresh(first.refreshToken)).status).toBe(401);
    expect((await refresh(second.refreshToken)).status).toBe(401);

    expect(await live()).toBe(1);
    await refresh(other.refreshToken).expect(200);
  });

  it('an archived account is not revived either', async () => {
    const first = await login();
    await refresh(first.refreshToken).expect(200);
    await prisma.user.update({ where: { userId: traineeId }, data: { archivedAt: new Date() } });
    try {
      expect((await refresh(first.refreshToken)).status).toBe(401);
      expect(await live()).toBe(0);
    } finally {
      await prisma.user.update({ where: { userId: traineeId }, data: { archivedAt: null } });
    }
  });
});
