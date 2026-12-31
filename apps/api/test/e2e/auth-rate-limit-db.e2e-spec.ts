/**
 * The sign-in rate-limit counters live in the database (table AuthRateLimitBucket). REAL PostgreSQL, real HTTP, real guard.
 *
 * Proves what the unit tests cannot: two separate Nest applications (two API instances, each with its own database connection)
 * share ONE counter; the counter survives closing an application and starting a new one (an API restart); the single statement
 * of the store is atomic under concurrent hits and restarts a finished window; the CHECK of the table holds; and the cleanup
 * method deletes the expired rows and keeps the live ones.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { IdentityModule } from '../../src/modules/identity/identity.module.js';
import { AuthRateLimitStore } from '../../src/modules/identity/rate-limit.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';
import { clearAuthRateLimits, counterKeys, uniqueClientIp } from '../support/auth-rate-limit-fixture.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The rate-limit database e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
// A password nobody has: made up at run time, so no password-like text is committed. Every login with it must fail with 401.
const WRONG_PASSWORD = `Wrong-${randomBytes(6).toString('hex')}-1x`;
const HOUR = 3_600_000;

describe.skipIf(!url)('auth rate limits in PostgreSQL', () => {
  const run = randomUUID().slice(0, 8).toUpperCase();
  // This file's own client address and identifiers: other spec files run at the same time against the same table.
  const clientIp = uniqueClientIp();
  const identifiers = new Set<string>();
  /** A fresh identifier per test, so no test inherits the count of another one. */
  const newIdentifier = (label: string) => {
    const identifier = `RL-${label}-${run}`;
    identifiers.add(identifier);
    return identifier;
  };
  /** Row keys that tests write directly, to delete afterwards. */
  const directKeys: string[] = [];

  type Instance = { app: INestApplication; prisma: PrismaService; store: AuthRateLimitStore; login: (identifier: string) => request.Test };
  const instances: Instance[] = [];
  let admin: PrismaService;

  /** One API instance: its own Prisma client (its own connections), its own Nest application, the default limits. */
  async function startInstance(): Promise<Instance> {
    const config = new ConfigService({
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
      JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000',
      MAIL_PROVIDER: 'console',
    });
    const prisma = new PrismaService(config);
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, IdentityModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    const app = module.createNestApplication({ logger: false });
    configureApp(app, { trustProxy: '1' });
    await app.init();
    const instance: Instance = {
      app,
      prisma,
      store: app.get(AuthRateLimitStore),
      login: (identifier) =>
        request(app.getHttpServer()).post('/auth/login').set('X-Forwarded-For', clientIp).send({ identifier, password: WRONG_PASSWORD }),
    };
    instances.push(instance);
    return instance;
  }

  async function stopInstance(instance: Instance) {
    await instance.app.close();
    await instance.prisma.$disconnect();
    const at = instances.indexOf(instance);
    if (at >= 0) instances.splice(at, 1);
  }

  /** The stored counter of one policy for this file's client address and an identifier. */
  async function storedCount(policyKeyIndex: 'login' | 'login-ip' | 'login-account', identifier: string) {
    const hash = sha256(identifier.trim().toLowerCase()).slice(0, 16);
    const key = sha256(
      policyKeyIndex === 'login' ? `login|${clientIp}|${hash}` : policyKeyIndex === 'login-ip' ? `login-ip|${clientIp}` : `login-account|${hash}`,
    );
    return admin.authRateLimitBucket.findUnique({ where: { key } });
  }

  beforeAll(async () => {
    admin = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    await clearAuthRateLimits(admin, clientIp);
  }, 30_000);

  afterEach(async () => {
    await clearAuthRateLimits(admin, clientIp, [...identifiers]);
    if (directKeys.length > 0) await admin.authRateLimitBucket.deleteMany({ where: { key: { in: directKeys.splice(0) } } });
    for (const instance of instances.splice(0)) await stopInstance(instance);
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  it('two API instances share one counter: the 11th login attempt for one identifier is 429, wherever the attempts went', async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const identifier = newIdentifier('shared');

    // Attempts 1 to 10 are split across the two applications; each one is a normal 401 (wrong password), none is limited yet.
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const response = await (attempt % 2 === 0 ? b : a).login(identifier);
      expect(response.status, `attempt ${attempt}`).toBe(401);
    }

    // The 11th is refused by whichever instance gets it, with the same answer as before.
    const refusedByA = await a.login(identifier);
    expect(refusedByA.status).toBe(429);
    expect(refusedByA.body).toMatchObject({ statusCode: 429, error: 'Too Many Requests', message: 'Too many attempts. Try again later.' });
    expect(Number(refusedByA.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(refusedByA.headers['retry-after'])).toBeLessThanOrEqual(900);
    expect(refusedByA.body.retryAfterSeconds).toBe(Number(refusedByA.headers['retry-after']));
    expect(JSON.stringify(refusedByA.body)).not.toContain(identifier);

    const refusedByB = await b.login(identifier);
    expect(refusedByB.status).toBe(429);

    // One row per policy in the table, counting every attempt of both instances (12 so far).
    expect((await storedCount('login-account', identifier))?.count).toBe(12);
    expect((await storedCount('login', identifier))?.count).toBe(12);
    expect((await storedCount('login-ip', identifier))?.count).toBe(12); // this file's own address: nobody else counts on it

    // Another identifier from the same address is not limited.
    expect((await a.login(newIdentifier('other'))).status).toBe(401);
  }, 60_000);

  it('the counter survives closing an application and starting a new one', async () => {
    const identifier = newIdentifier('restart');
    const first = await startInstance();

    for (let attempt = 1; attempt <= 6; attempt += 1) {
      expect((await first.login(identifier)).status).toBe(401);
    }
    await stopInstance(first); // the API process ends

    // The rows are still there while no application runs.
    expect((await storedCount('login-account', identifier))?.count).toBe(6);

    const second = await startInstance(); // the API starts again
    for (let attempt = 7; attempt <= 10; attempt += 1) {
      expect((await second.login(identifier)).status, `attempt ${attempt}`).toBe(401);
    }
    expect((await second.login(identifier)).status).toBe(429); // the 11th, counted across the restart
    expect((await storedCount('login-account', identifier))?.count).toBe(11);
  }, 60_000);

  it('stores only a SHA-256 hex key: no readable IP, email or Trainee ID in the table', async () => {
    const a = await startInstance();
    const identifier = newIdentifier('hashed');

    await a.login(identifier);

    const rows = await admin.authRateLimitBucket.findMany({ where: { key: { in: counterKeys(clientIp, [identifier]) } } });
    const idHash = sha256(identifier.toLowerCase()).slice(0, 16);
    expect(rows.map((row) => row.key).sort()).toEqual(
      [sha256(`login|${clientIp}|${idHash}`), sha256(`login-ip|${clientIp}`), sha256(`login-account|${idHash}`)].sort(),
    );
    // The window and the time stamp come from the DATABASE clock, so compare with the database clock, not with this computer's.
    const [{ now }] = await admin.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
    for (const row of rows) {
      expect(row.key).toMatch(/^[0-9a-f]{64}$/);
      expect(row.key).not.toContain(clientIp);
      expect(JSON.stringify(row)).not.toContain(identifier);
      // resetAt is the start of the first hit plus the window: 900 s for all three login policies.
      expect(row.resetAt.getTime() - now.getTime()).toBeGreaterThan(890_000);
      expect(row.resetAt.getTime() - now.getTime()).toBeLessThanOrEqual(900_000);
      // updatedAt is a UTC time written by the statement, not shifted by the time zone of the database session.
      expect(Math.abs(row.updatedAt.getTime() - now.getTime())).toBeLessThan(60_000);
    }
  }, 30_000);

  describe('the store statement', () => {
    it('is atomic: concurrent hits from two instances never lose a count', async () => {
      const [a, b] = [await startInstance(), await startInstance()];
      const key = `e2e-atomic|${run}`;
      directKeys.push(sha256(key));

      const results = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? a : b).store.hit(key, 25, HOUR)));

      expect(results.filter((result) => result.allowed)).toHaveLength(25);
      expect(results.filter((result) => !result.allowed)).toHaveLength(15);
      expect((await admin.authRateLimitBucket.findUnique({ where: { key: sha256(key) } }))?.count).toBe(40);
    }, 30_000);

    it('keeps the window of the first hit, and restarts at 1 once the window is over', async () => {
      const a = await startInstance();
      const key = `e2e-window|${run}`;
      directKeys.push(sha256(key));

      expect(await a.store.hit(key, 2, 3000)).toMatchObject({ allowed: true, remaining: 1, retryAfterSeconds: 3 });
      const firstRow = (await admin.authRateLimitBucket.findUnique({ where: { key: sha256(key) } }))!;
      expect(await a.store.hit(key, 2, 3000)).toMatchObject({ allowed: true, remaining: 0 });
      const third = await a.store.hit(key, 2, 3000);
      expect(third.allowed).toBe(false);
      expect(third.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(third.retryAfterSeconds).toBeLessThanOrEqual(3);
      const afterThree = (await admin.authRateLimitBucket.findUnique({ where: { key: sha256(key) } }))!;
      expect(afterThree.count).toBe(3);
      expect(afterThree.resetAt.getTime()).toBe(firstRow.resetAt.getTime()); // the window did not move

      await new Promise((resolve) => setTimeout(resolve, 3300)); // the window is over (database clock)

      expect(await a.store.hit(key, 2, 3000)).toMatchObject({ allowed: true, remaining: 1 });
      const restarted = (await admin.authRateLimitBucket.findUnique({ where: { key: sha256(key) } }))!;
      expect(restarted.count).toBe(1);
      expect(restarted.resetAt.getTime()).toBeGreaterThan(firstRow.resetAt.getTime());
    }, 30_000);

    it('the table refuses a counter below 1 (CHECK count >= 1)', async () => {
      const key = sha256(`e2e-check|${run}`);
      directKeys.push(key);

      await expect(
        admin.authRateLimitBucket.create({ data: { key, count: 0, resetAt: new Date(Date.now() + HOUR) } }),
      ).rejects.toThrow();
      expect(await admin.authRateLimitBucket.findUnique({ where: { key } })).toBeNull();
    });
  });

  describe('deleteExpired', () => {
    it('removes an expired row and keeps a live one', async () => {
      const a = await startInstance();
      const expiredKey = sha256(`e2e-expired|${run}`);
      const liveKey = sha256(`e2e-live|${run}`);
      directKeys.push(expiredKey, liveKey);
      await admin.authRateLimitBucket.createMany({
        data: [
          { key: expiredKey, count: 4, resetAt: new Date(Date.now() - 60_000) },
          { key: liveKey, count: 4, resetAt: new Date(Date.now() + HOUR) },
        ],
      });

      // Other spec files run at the same time, so their own expired rows may go too: the count is at least 1.
      expect(await a.store.deleteExpired()).toBeGreaterThanOrEqual(1);

      expect(await admin.authRateLimitBucket.findUnique({ where: { key: expiredKey } })).toBeNull();
      expect((await admin.authRateLimitBucket.findUnique({ where: { key: liveKey } }))?.count).toBe(4);
    }, 30_000);
  });
});
