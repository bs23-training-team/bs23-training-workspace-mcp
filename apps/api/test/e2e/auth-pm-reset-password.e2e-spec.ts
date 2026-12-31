/**
 * POST /auth/accounts/trainees/:userId/reset-password end to end: a PM sets a temporary password for a trainee. REAL PostgreSQL.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { resetLockKey } from '../../src/modules/identity/account-provisioning.service.js';
import { IdentityModule } from '../../src/modules/identity/identity.module.js';
import { hashPassword } from '../../src/modules/identity/password.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';
import { clearAuthRateLimits, uniqueClientIp } from '../support/auth-rate-limit-fixture.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The PM password reset e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

const RATE_LIMIT = 20;
const OLD_PASSWORD = `Old-${randomBytes(6).toString('hex')}-Pw1`;
const NEW_PASSWORD = `New-${randomBytes(6).toString('hex')}-Pw2`;

describe.skipIf(!url)('PM resets a trainee password against PostgreSQL', () => {
  const run = randomUUID().slice(0, 8).toUpperCase(); // the sign-in upper-cases a user ID
  const pmId = `PM-${run}`;
  const pmEmail = `pm-${run}@example.test`;
  const traineeId = `BS-${run}`;
  const otherTraineeId = `BS-O-${run}`;
  const archivedId = `BS-A-${run}`;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  // Its own client address: the counters are rows of the database, shared by every spec file that runs at the same time.
  const clientIp = uniqueClientIp();
  const counted = () => [traineeId, otherTraineeId, archivedId, pmEmail];

  const post = (path: string, token?: string) => {
    const call = request(app.getHttpServer()).post(path).set('X-Forwarded-For', clientIp);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };
  const login = (identifier: string, password: string) => post('/auth/login').send({ identifier, password });
  const reset = (id: string, token?: string) => post(`/auth/accounts/trainees/${encodeURIComponent(id)}/reset-password`, token);

  beforeAll(async () => {
    const config = new ConfigService({
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
      JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000',
      MAIL_PROVIDER: 'console',
      AUTH_RATE_LIMIT_ACCOUNT_PASSWORD_RESET_MAX: String(RATE_LIMIT),
    });
    prisma = new PrismaService(config);
    workspaceId = (await prisma.workspace.create({ data: { name: 'PM reset e2e', slug: `pr-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'PM reset e2e other', slug: `pr-o-${run}` } })).id;
    const passwordHash = await hashPassword(OLD_PASSWORD);
    await prisma.pm.create({ data: { pmId, workspaceId, name: pmId, email: pmEmail, emailVerified: true } });
    await prisma.credential.create({ data: { workspaceId, pmId, passwordHash } });
    for (const [id, ws, extra] of [
      [traineeId, workspaceId, {}],
      [otherTraineeId, otherWorkspaceId, {}],
      [archivedId, workspaceId, { archivedAt: new Date() }],
    ] as const) {
      await prisma.user.create({
        data: {
          userId: id, workspaceId: ws, pmId, name: id, email: `${id}@example.test`.toLowerCase(), emailVerified: true, resource: 'TRAINEE',
          position: 'BACKEND', attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false, ...extra,
        },
      });
      await prisma.credential.create({ data: { workspaceId: ws, userId: id, passwordHash } });
    }

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, IdentityModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app, { trustProxy: '1' });
    await app.init();
  }, 30_000);

  beforeEach(async () => {
    await clearAuthRateLimits(prisma, clientIp, counted());
  });

  afterAll(async () => {
    try {
      await clearAuthRateLimits(prisma, clientIp, counted());
      const ids = [workspaceId, otherWorkspaceId].filter(Boolean);
      for (const id of ids) {
        await prisma.notification.deleteMany({ where: { workspaceId: id } });
        await prisma.authToken.deleteMany({ where: { workspaceId: id } });
        await prisma.session.deleteMany({ where: { workspaceId: id } });
        await prisma.credential.deleteMany({ where: { workspaceId: id } });
        await prisma.user.deleteMany({ where: { workspaceId: id } });
      }
      // A user of the other workspace points at this PM, so every user goes first.
      for (const id of ids) {
        await prisma.pm.deleteMany({ where: { workspaceId: id } });
        await prisma.workspace.delete({ where: { id } });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  it('answers 401 without a token and 403 for a trainee token', async () => {
    await reset(traineeId).expect(401);
    const trainee = (await login(traineeId, OLD_PASSWORD).expect(200)).body as { accessToken: string };
    await reset(traineeId, trainee.accessToken).expect(403);
    await reset(otherTraineeId, trainee.accessToken).expect(403);
  });

  it('resets: the old password and the old sessions stop working, the temporary one works and must be changed', async () => {
    const oldSession = (await login(traineeId, OLD_PASSWORD).expect(200)).body as { accessToken: string };
    await request(app.getHttpServer()).get('/auth/me').set('Authorization', `Bearer ${oldSession.accessToken}`).expect(200);
    const pm = (await login(pmEmail, OLD_PASSWORD).expect(200)).body as { accessToken: string };

    const response = await reset(traineeId, pm.accessToken).expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const { temporaryPassword } = response.body as { temporaryPassword: string };
    expect(Object.keys(response.body as object)).toEqual(['temporaryPassword']);
    expect(temporaryPassword.length).toBeGreaterThanOrEqual(12);

    await request(app.getHttpServer()).get('/auth/me').set('Authorization', `Bearer ${oldSession.accessToken}`).expect(401);
    await login(traineeId, OLD_PASSWORD).expect(401);

    const temp = (await login(traineeId, temporaryPassword).expect(200)).body as { accessToken: string; user: { mustChangePassword: boolean } };
    expect(temp.user.mustChangePassword).toBe(true);

    await post('/auth/password/change', temp.accessToken)
      .send({ currentPassword: temporaryPassword, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD })
      .expect(200);
    const changed = (await login(traineeId, NEW_PASSWORD).expect(200)).body as { user: { mustChangePassword: boolean } };
    expect(changed.user.mustChangePassword).toBe(false);
    await login(traineeId, temporaryPassword).expect(401);
  });

  it('writes a notice for the trainee with no password in it', async () => {
    const pm = (await login(pmEmail, OLD_PASSWORD).expect(200)).body as { accessToken: string };
    const { temporaryPassword } = (await reset(traineeId, pm.accessToken).expect(200)).body as { temporaryPassword: string };
    const notices = await prisma.notification.findMany({ where: { workspaceId, userId: traineeId, title: 'Your PM reset your password' } });
    expect(notices.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(notices)).not.toContain(temporaryPassword);
  });

  it('answers 404 for a PM id, an unknown id and a trainee of another workspace, and 409 for an archived trainee', async () => {
    const pm = (await login(pmEmail, OLD_PASSWORD).expect(200)).body as { accessToken: string };
    for (const id of [pmId, 'BS-NOPE', otherTraineeId]) {
      expect((await reset(id, pm.accessToken).expect(404)).body).toMatchObject({ message: 'Trainee not found.' });
    }
    await reset(archivedId, pm.accessToken).expect(409);
    const other = await prisma.credential.findFirstOrThrow({ where: { userId: otherTraineeId } });
    expect(other.passwordChangedAt).toBeNull();
  });

  it('serializes resets of one trainee with the advisory lock: 409 while another reset holds it, 200 once it is free', async () => {
    const pm = (await login(pmEmail, OLD_PASSWORD).expect(200)).body as { accessToken: string };

    await prisma.$transaction(async (tx) => {
      // Stands in for a reset of the same trainee that is still running in another connection.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${resetLockKey(traineeId)}))`;
      const busy = await reset(traineeId, pm.accessToken);
      expect(busy.status).toBe(409);
      expect(busy.body).toMatchObject({ message: 'A reset for this trainee is already in progress.' });
      expect(busy.headers['cache-control']).toBe('no-store');
    });

    const again = await reset(traineeId, pm.accessToken);
    expect(again.status).toBe(200);
    expect(typeof again.body.temporaryPassword).toBe('string');
  });

  it('two simultaneous resets never both fail and never end in a server error', async () => {
    const pm = (await login(pmEmail, OLD_PASSWORD).expect(200)).body as { accessToken: string };
    const answers = await Promise.all([reset(traineeId, pm.accessToken), reset(traineeId, pm.accessToken)]);
    const statuses = answers.map((answer) => answer.status).sort((a, b) => a - b);

    expect(statuses.every((status) => status === 200 || status === 409)).toBe(true);
    expect(statuses).toContain(200);
  });

  it('answers 429 with Retry-After once the limit of the route is used', async () => {
    const pm = (await login(pmEmail, OLD_PASSWORD).expect(200)).body as { accessToken: string };
    let limited: request.Response | undefined;
    for (let i = 0; i < RATE_LIMIT + 2 && !limited; i += 1) {
      const response = await reset('BS-NOPE', pm.accessToken);
      if (response.status === 429) limited = response;
    }
    expect(limited?.status).toBe(429);
    expect(limited?.headers['retry-after']).toBeDefined();
  });
});
