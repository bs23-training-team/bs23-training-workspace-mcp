import { randomUUID } from 'node:crypto';
import type { IncomingMessage, RequestListener, Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { validateEnv } from '../../../../../src/config/env.validation.js';
import { PrismaModule } from '../../../../../src/prisma/prisma.module.js';
import { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { JwtAuthGuard } from '../../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { GrowthCoreModule } from '../../../../../src/modules/growth-core/growth-core.module.js';
import { ensureTestJwtSecrets } from '../../../../support/modules/growth-core/testing/test-env.js';
import { parseDay } from '../../../../../src/modules/growth-core/time/org-time.js';
import { XpLedgerService } from '../../../../../src/modules/growth-core/xp/xp-ledger.service.js';
import type { RequestUser } from '../../../../../src/modules/growth-core/http/actor.js';
import { configureApp } from '../../../../../src/config/configure-app.js';

// GET /badges, GET /pm/growth-summary and the optional `kind` of POST /pm/badges, end to end with the real database.
// req.user is set by the test on the request (no header says who is calling); the identity module's guard is replaced by one that lets
// everything through. Needs the local database. Run: pnpm --filter api test:e2e
// Own temporary workspace. A and B belong to PM001, C to PM002 (a PM sees every active user: the directory's rule).

ensureTestJwtSecrets();

describe('read routes: badge catalogue and PM growth summary (database)', () => {
  const tag = randomUUID().slice(0, 6);
  const [A, B, C] = [`RRA${tag}`, `RRB${tag}`, `RRC${tag}`]; // names "Name RRA..." sort A, B, C
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: XpLedgerService;
  let workspaceId: string;
  let seq = 0;

  const pm = (pmId = 'PM001'): RequestUser => ({ sub: pmId, sid: 'test-session', workspaceId, role: 'PM' });
  const trainee = (userId: string): RequestUser => ({ sub: userId, sid: 'test-session', workspaceId, role: 'USER' });
  const target = (user: RequestUser | null): RequestListener | Server => {
    if (!user) return app.getHttpServer() as Server;
    const handler = app.getHttpAdapter().getInstance() as RequestListener;
    return (req, res) => {
      (req as IncomingMessage & { user?: RequestUser }).user = user;
      handler(req, res);
    };
  };
  const as = (user: RequestUser | null) => ({
    get: (url: string) => request(target(user)).get(url),
    post: (url: string) => request(target(user)).post(url),
  });
  const errorCode = (res: request.Response) => (res.body as { error?: { code?: string } }).error?.code;

  const makeUser = (userId: string, pmId: string) =>
    prisma.user.create({
      data: {
        userId,
        workspaceId,
        email: `${userId.toLowerCase()}@read-routes-test.invalid`,
        name: `Name ${userId}`,
        resource: 'TRAINEE',
        pmId,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: parseDay('2026-01-01'),
      },
    });
  const xp = (userId: string, amount: number, status: 'AWARDED' | 'PENDING' | 'HELD') =>
    ledger.createEvent({
      workspaceId,
      userId,
      source: 'MANUAL_ADJUSTMENT',
      amount,
      status,
      key: `manual:${userId}:${++seq}`,
      evidence: 'test XP',
      occurredOn: parseDay('2026-11-17'),
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }), PrismaModule, GrowthCoreModule],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = moduleRef.get(PrismaService);
    ledger = moduleRef.get(XpLedgerService);
    workspaceId = (await prisma.workspace.create({ data: { name: 'Read routes test', slug: `t-read-${tag}` } })).id;
    await prisma.xpRule.create({ data: { workspaceId } });
    await makeUser(A, 'PM001');
    await makeUser(B, 'PM001');
    await makeUser(C, 'PM002');
  });

  afterEach(async () => {
    await prisma.badgeAward.deleteMany({ where: { workspaceId } });
    await prisma.badge.deleteMany({ where: { workspaceId } });
    await prisma.streak.deleteMany({ where: { workspaceId } });
    await prisma.xpEvent.deleteMany({ where: { workspaceId } });
    await prisma.level.deleteMany({ where: { workspaceId } });
  });

  afterAll(async () => {
    await prisma.badgeAward.deleteMany({ where: { workspaceId } });
    await prisma.badge.deleteMany({ where: { workspaceId } });
    await prisma.streak.deleteMany({ where: { workspaceId } });
    await prisma.xpEvent.deleteMany({ where: { workspaceId } });
    await prisma.level.deleteMany({ where: { workspaceId } });
    await prisma.notification.deleteMany({ where: { workspaceId } }); // the real notice service writes rows now
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.xpRule.deleteMany({ where: { workspaceId } });
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await app.close();
  });

  describe('POST /pm/badges: kind is optional', () => {
    it('makes a badge with a rule Behavioral and a badge without one Special', async () => {
      const auto = await as(pm()).post('/pm/badges').send({ name: 'Streaker', icon: '🔥', criteria: '5 days', ruleType: 'SPRINT_STREAK', threshold: 5 });
      const manual = await as(pm()).post('/pm/badges').send({ name: 'Helper', icon: '🏅', criteria: 'Helps' });
      expect([auto.status, manual.status]).toEqual([201, 201]);
      const kinds = await prisma.badge.findMany({ where: { workspaceId }, select: { name: true, kind: true } });
      expect(kinds.sort((x, y) => x.name.localeCompare(y.name))).toEqual([
        { name: 'Helper', kind: 'SPECIAL' },
        { name: 'Streaker', kind: 'BEHAVIORAL' },
      ]);
    });

    it('still refuses a kind that does not fit the rule', async () => {
      const a = await as(pm()).post('/pm/badges').send({ name: 'No rule', icon: '🏅', criteria: 'x', kind: 'BEHAVIORAL' });
      const b = await as(pm()).post('/pm/badges').send({ name: 'With rule', icon: '🏅', criteria: 'x', kind: 'SPECIAL', ruleType: 'SPRINT_STREAK', threshold: 3 });
      expect([a.status, errorCode(a)]).toEqual([422, 'BADGE_RULE']);
      expect([b.status, errorCode(b)]).toEqual([422, 'BADGE_RULE']);
      expect(await prisma.badge.count({ where: { workspaceId } })).toBe(0);
    });
  });

  describe('GET /badges', () => {
    it('answers a user with their own view and a PM with the PM view', async () => {
      await as(pm()).post('/pm/badges').send({ name: 'Streaker', icon: '🔥', criteria: '5 days', ruleType: 'SPRINT_STREAK', threshold: 5 });
      const mine = await as(trainee(A)).get('/badges');
      expect(mine.status).toBe(200);
      expect(mine.body).toMatchObject({
        viewer: 'USER',
        nextCursor: null,
        badges: [{ name: 'Streaker', kind: 'BEHAVIORAL', rule: { type: 'SPRINT_STREAK', threshold: 5 }, mine: null, progress: { value: 0, threshold: 5 } }],
      });
      const all = await as(pm()).get('/badges');
      expect(all.body).toMatchObject({ viewer: 'PM', badges: [{ name: 'Streaker', awards: [] }] });
    });

    it('is refused without a sign-in and refuses a bad cursor', async () => {
      expect((await as(null).get('/badges')).status).toBe(401);
      const bad = await as(pm()).get('/badges?cursor=abc');
      expect([bad.status, errorCode(bad)]).toEqual([400, 'VALIDATION']);
    });
  });

  describe('GET /me/growth: the way to the next level', () => {
    const levels = () =>
      prisma.level.createMany({
        data: [
          { workspaceId, name: 'Rookie', minXp: 0 },
          { workspaceId, name: 'Builder', minXp: 100 },
          { workspaceId, name: 'Expert', minXp: 300 },
        ],
      });

    it('gives the next level and the XP still needed', async () => {
      await levels();
      await xp(A, 120, 'AWARDED');
      await xp(A, 500, 'PENDING'); // waiting XP does not move the level
      const res = await as(trainee(A)).get('/me/growth');
      expect(res.body).toMatchObject({ awardedXp: 120, level: 'Builder', nextLevel: { name: 'Expert', minXp: 300 }, xpToNext: 180 });
    });

    it('exactly on a threshold counts as reached', async () => {
      await levels();
      await xp(A, 100, 'AWARDED');
      expect((await as(trainee(A)).get('/me/growth')).body).toMatchObject({ level: 'Builder', nextLevel: { name: 'Expert' }, xpToNext: 200 });
    });

    it('has no next level at the top level, and none when the workspace has no levels', async () => {
      await levels();
      await xp(A, 350, 'AWARDED');
      expect((await as(trainee(A)).get('/me/growth')).body).toMatchObject({ level: 'Expert', nextLevel: null, xpToNext: null });
      await prisma.level.deleteMany({ where: { workspaceId } });
      expect((await as(trainee(A)).get('/me/growth')).body).toMatchObject({ level: null, nextLevel: null, xpToNext: null });
    });
  });

  describe('GET /pm/xp-events: names and several statuses', () => {
    it('answers the waiting queue (PENDING,HELD) in one call, with the user name, and leaves out other statuses', async () => {
      await xp(A, 10, 'PENDING');
      await xp(B, 20, 'HELD');
      await xp(A, 30, 'AWARDED');
      const res = await as(pm()).get('/pm/xp-events?status=PENDING,HELD');
      expect(res.status).toBe(200);
      const events = (res.body as { events: { status: string; userId: string; userName: string }[] }).events;
      expect(events.map((e) => e.status).sort()).toEqual(['HELD', 'PENDING']);
      expect(events.find((e) => e.userId === A)?.userName).toBe(`Name ${A}`);
      // one status still works, and no status means all of them
      expect(((await as(pm()).get('/pm/xp-events?status=AWARDED')).body as { events: unknown[] }).events).toHaveLength(1);
      expect(((await as(pm()).get('/pm/xp-events')).body as { events: unknown[] }).events).toHaveLength(3);
    });

    it('refuses an unknown status in the list, and the owner sees no name field on their own events', async () => {
      const bad = await as(pm()).get('/pm/xp-events?status=PENDING,DONE');
      expect([bad.status, errorCode(bad)]).toEqual([400, 'VALIDATION']);
      await xp(A, 10, 'PENDING');
      const own = (await as(trainee(A)).get('/me/xp-events')).body as { events: Record<string, unknown>[] };
      expect(own.events).toHaveLength(1);
      expect(own.events[0]).not.toHaveProperty('userName');
    });
  });

  describe('GET /pm/xp-events: every active user, marked managedByYou (FR-GRW-59)', () => {
    type Row = { userId: string; managedByYou: boolean };
    const rows = async (url: string) =>
      ((await as(pm()).get(url)).body as { events: Row[] }).events
        .map((e) => [e.userId, e.managedByYou])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0])));

    it("lists another PM's active user too, always managedByYou", async () => {
      await xp(A, 10, 'PENDING');
      await xp(C, 20, 'PENDING');
      expect(await rows('/pm/xp-events')).toEqual([[A, true], [C, true]]);
      expect(await rows(`/pm/xp-events?userId=${C}`)).toEqual([[C, true]]);
    });

    it("keeps an archived user visible to every PM of the workspace", async () => {
      await xp(A, 10, 'PENDING');
      await xp(B, 15, 'PENDING'); // PM001's user, archived below
      await xp(C, 20, 'PENDING'); // PM002's user, archived below
      await prisma.user.updateMany({ where: { workspaceId, userId: { in: [B, C] } }, data: { archivedAt: new Date('2026-11-18T00:00:00Z') } });
      try {
        expect(await rows('/pm/xp-events')).toEqual([[A, true], [B, true], [C, true]]);
        expect((await as(pm()).get(`/pm/xp-events?userId=${C}`)).status).toBe(200);
        expect((await as(pm()).get(`/pm/xp-events?userId=${B}`)).status).toBe(200);
      } finally {
        await prisma.user.updateMany({ where: { workspaceId, userId: { in: [B, C] } }, data: { archivedAt: null } });
      }
    });
  });

  describe('paging (FR-GRW-53)', () => {
    type Page = { events: unknown[]; nextCursor: string | null };

    it('gives 20 XP events when no limit is sent, the asked number with one, and refuses a wrong limit', async () => {
      for (let i = 0; i < 21; i += 1) await xp(A, 1, 'PENDING');
      for (const [user, url] of [[pm(), '/pm/xp-events'], [trainee(A), '/me/xp-events']] as const) {
        const first = (await as(user).get(url)).body as Page;
        expect([first.events.length, first.nextCursor]).toEqual([20, '20']);
        expect(((await as(user).get(`${url}?limit=3`)).body as Page).events).toHaveLength(3);
        expect(((await as(user).get(`${url}?limit=500`)).body as Page).events).toHaveLength(21);
        const bad = await as(user).get(`${url}?limit=0`);
        expect([bad.status, errorCode(bad)]).toEqual([400, 'VALIDATION']);
      }
    });

    it('pages the holders of a badge for a PM only', async () => {
      const created = await as(pm()).post('/pm/badges').send({ name: 'Holder pages', icon: '🏅', criteria: 'x' });
      const { badgeId } = created.body as { badgeId: string };
      await as(pm()).post(`/pm/badges/${badgeId}/awards`).send({ userId: A, evidence: 'one' });
      await as(pm()).post(`/pm/badges/${badgeId}/awards`).send({ userId: B, evidence: 'two' });

      const first = await as(pm()).get(`/pm/badges/${badgeId}/awards?limit=1`);
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ awards: [{ userId: A, evidence: 'one' }], nextCursor: '1' });
      const second = await as(pm()).get(`/pm/badges/${badgeId}/awards?limit=1&cursor=1`);
      expect(second.body).toMatchObject({ awards: [{ userId: B, evidence: 'two' }], nextCursor: null });
      expect((await as(trainee(A)).get(`/pm/badges/${badgeId}/awards`)).status).toBe(403);
      expect((await as(pm()).get(`/pm/badges/${randomUUID()}/awards`)).status).toBe(404);
    });
  });

  describe("GET /pm/users/:id/growth: one user's summary for a PM", () => {
    it("answers any PM with the user's XP, pending XP, streak and held badges", async () => {
      await xp(A, 40, 'AWARDED');
      await xp(A, 15, 'PENDING');
      const created = await as(pm()).post('/pm/badges').send({ name: 'Profile badge', icon: '🏅', criteria: 'x' });
      const { badgeId } = created.body as { badgeId: string };
      await as(pm()).post(`/pm/badges/${badgeId}/awards`).send({ userId: A, evidence: 'private words' });

      for (const reader of [pm('PM001'), pm('PM002')]) {
        const res = await as(reader).get(`/pm/users/${A}/growth`);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
          awardedXp: 40,
          pendingXp: 15,
          streak: { current: 0, longest: 0 },
          badges: [{ badgeId, name: 'Profile badge', icon: '🏅' }],
        });
        expect(JSON.stringify(res.body)).not.toContain('private words');
      }
    });

    it('refuses a user and an unknown user, and shows an archived user to every PM', async () => {
      expect((await as(trainee(A)).get(`/pm/users/${A}/growth`)).status).toBe(403);
      const unknown = await as(pm()).get('/pm/users/NOBODY/growth');
      expect([unknown.status, errorCode(unknown)]).toEqual([404, 'NOT_FOUND']);
      await prisma.user.update({ where: { userId: C }, data: { archivedAt: new Date('2026-11-10T00:00:00Z') } });
      expect((await as(pm('PM001')).get(`/pm/users/${C}/growth`)).status).toBe(200);
      expect((await as(pm('PM002')).get(`/pm/users/${C}/growth`)).status).toBe(200);
      await prisma.user.update({ where: { userId: C }, data: { archivedAt: null } });
    });
  });

  describe('GET /pm/growth-summary', () => {
    it('lists every active user by name with awarded XP, pending XP, level and the stored streak', async () => {
      await prisma.level.createMany({
        data: [
          { workspaceId, name: 'Rookie', minXp: 0 },
          { workspaceId, name: 'Builder', minXp: 100 },
        ],
      });
      await xp(A, 120, 'AWARDED');
      await xp(A, 30, 'PENDING');
      await xp(A, 20, 'HELD');
      await xp(B, 40, 'AWARDED');
      await prisma.streak.create({ data: { workspaceId, userId: A, current: 3, longest: 7 } });

      const res = await as(pm()).get('/pm/growth-summary');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        nextCursor: null,
        users: [
          { userId: A, name: `Name ${A}`, managedByYou: true, awardedXp: 120, pendingXp: 50, level: 'Builder', streak: { current: 3, longest: 7 } },
          { userId: B, name: `Name ${B}`, managedByYou: true, awardedXp: 40, pendingXp: 0, level: 'Rookie', streak: { current: 0, longest: 0 } },
          // C was created by PM002 and is still listed: every PM manages every user of the workspace
          { userId: C, name: `Name ${C}`, managedByYou: true, awardedXp: 0, pendingXp: 0, level: 'Rookie', streak: { current: 0, longest: 0 } },
        ],
      });
    });

    it('does not list archived users, and counts only AWARDED XP in the total', async () => {
      await prisma.user.update({ where: { userId: B }, data: { archivedAt: new Date('2026-11-18T00:00:00Z') } });
      await xp(A, 50, 'AWARDED');
      await xp(A, 500, 'PENDING');
      const res = await as(pm()).get('/pm/growth-summary');
      const users = (res.body as { users: { userId: string; awardedXp: number }[] }).users;
      expect(users.map((u) => u.userId)).toEqual([A, C]);
      expect(users[0]?.awardedXp).toBe(50);
      await prisma.user.update({ where: { userId: B }, data: { archivedAt: null } });
    });

    it('is for PMs only and needs a sign-in', async () => {
      expect((await as(trainee(A)).get('/pm/growth-summary')).status).toBe(403);
      expect((await as(null).get('/pm/growth-summary')).status).toBe(401);
    });
  });
});
