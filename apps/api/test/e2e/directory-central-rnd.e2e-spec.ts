/**
 * Central R&D details of a user, end to end over HTTP against REAL PostgreSQL (the unit tests use a mocked Prisma):
 * create a Central R&D user with the details and no departure date, read them back as the PM and as the user, edit them,
 * filter and sort the All Users list, the values the filters offer, Change billing, the export, and the nightly job.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 * It writes rows only inside its own two workspaces and removes them at the end. The migration must already be applied.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes pnpm --filter api test:e2e
 *
 * What it proves that a mocked Prisma cannot: the case-insensitive filter is an exact match (`_` and `%` are not wildcards),
 * empty values sort last in both directions, paging with ties neither repeats nor skips a user, `central-rnd-values` is not read
 * as `:userId`, and a user with no departure date is never archived by the real job.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DirectoryModule } from '../../src/modules/directory/directory.module.js';
import { archiveDepartedUsers } from '../../src/modules/identity/lifecycle.js';
import { IdentityModule } from '../../src/modules/identity/identity.module.js';
import { hashPassword } from '../../src/modules/identity/password.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { configureApp } from '../../src/config/configure-app.js';
import { clearAuthRateLimits, uniqueClientIp } from '../support/auth-rate-limit-fixture.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The Central R&D e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

const PASSWORD = `Pw-${randomBytes(6).toString('hex')}-1a`;
const NEW_PASSWORD = `New-${randomBytes(6).toString('hex')}-2b`;
const DETAILS = ['expertise', 'billType', 'nonBilledSince', 'sbu', 'plannedStatus', 'experience', 'notes'] as const;

type Item = { userId: string; name: string; billType: string | null; sbu: string | null } & Record<string, unknown>;

describe.skipIf(!url)('Central R&D details over HTTP against PostgreSQL', () => {
  const run = randomUUID().slice(0, 8).toUpperCase();
  const pmId = `PM-${run}`;
  const pm2Id = `PM2-${run}`;
  const otherPmId = `PMO-${run}`;
  const pmEmail = `pm-${run}@example.test`.toLowerCase();
  const pm2Email = `pm2-${run}@example.test`.toLowerCase();
  const id = (tag: string) => `BS-${run}-${tag}`;
  // The users of the list tests (all in workspace A). Names are chosen so the order of every sort is clear in any collation.
  const [CARA, BEA, ABEL, ZED, MIA, ARCHIVED, TRAINEE, UNDER, EX, OTHER_WS, JOB_GONE] = [
    'CARA', 'BEA', 'ABEL', 'ZED', 'MIA', 'ARCH', 'TRN', 'UNDER', 'EX', 'OTHW', 'GONE',
  ].map(id);
  let workspaceId: string;
  let otherWorkspaceId: string;
  let teamId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  const clientIp = uniqueClientIp();
  const createdIds: string[] = [];
  const counted = () => [pmEmail, pm2Email, CARA, TRAINEE];

  const call = (method: 'get' | 'post' | 'put' | 'patch', path: string, token?: string) => {
    const r = request(app.getHttpServer())[method](path).set('X-Forwarded-For', clientIp);
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  const login = async (identifier: string, password = PASSWORD) =>
    ((await call('post', '/auth/login').send({ identifier, password }).expect(200)).body as { accessToken: string }).accessToken;
  const list = async (token: string, query: string) => (await call('get', `/directory/users?${query}`, token).expect(200)).body as { items: Item[]; total: number; totalPages: number };
  const names = (items: Item[]) => items.map((i) => i.name);
  // "Today" in Asia/Dhaka and a day moved by whole days, written independently of the API's own helper.
  const dhakaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const dayShift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

  let pm: string;
  let pm2: string;
  let trainee: string;

  const seed = (userId: string, name: string, extra: Record<string, unknown> = {}, ws = workspaceId, owner = pmId) =>
    prisma.user.create({
      data: {
        userId, workspaceId: ws, pmId: owner, name, email: `${userId}@example.test`.toLowerCase(), emailVerified: true, resource: 'CENTRAL_RND',
        position: 'BACKEND', attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false, ...extra,
      },
    });

  beforeAll(async () => {
    const config = new ConfigService({
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
      JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000',
      MAIL_PROVIDER: 'disabled',
    });
    prisma = new PrismaService(config);
    workspaceId = (await prisma.workspace.create({ data: { name: 'Central R&D e2e', slug: `crnd-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'Central R&D e2e other', slug: `crnd-o-${run}` } })).id;
    const passwordHash = await hashPassword(PASSWORD);
    for (const [pid, ws, email] of [[pmId, workspaceId, pmEmail], [pm2Id, workspaceId, pm2Email], [otherPmId, otherWorkspaceId, `pmo-${run}@example.test`.toLowerCase()]] as const) {
      await prisma.pm.create({ data: { pmId: pid, workspaceId: ws, name: pid, email, emailVerified: true } });
      await prisma.credential.create({ data: { workspaceId: ws, pmId: pid, passwordHash } });
    }
    teamId = (await prisma.team.create({ data: { workspaceId, name: `Team ${run}`, pmId } })).id;

    // billType: Alpha (Cara, Zed), Beta (Bea), none (Abel, Mia). sbu: S1 (Bea, Zed), S2 (Cara, Mia), none (Abel).
    await seed(CARA, 'Cara', { billType: 'Alpha', sbu: 'S2', expertise: 'Keep me', notes: 'Keep my notes', plannedStatus: 'Continues on the portal', experience: '4 years', nonBilledSince: new Date('2026-06-01') });
    await seed(BEA, 'Bea', { billType: 'Beta', sbu: 'S1' });
    await seed(ABEL, 'Abel');
    await seed(ZED, 'Zed', { billType: 'Alpha', sbu: 'S1' });
    await seed(MIA, 'Mia', { sbu: 'S2' });
    await seed(ARCHIVED, 'Archie', { billType: 'Archived-only', sbu: 'S9', archivedAt: new Date('2026-02-01') });
    // Not Central R&D: their values are not offered by the filters, but the filter still matches them when asked (an exact match).
    await seed(TRAINEE, 'Tess Trainee', { resource: 'TRAINEE', billType: 'Trainee-only' });
    await seed(UNDER, 'Under Score', { resource: 'TRAINEE', billType: 'Non_billed' });
    await seed(EX, 'Ex Mark', { resource: 'TRAINEE', billType: 'NonXbilled' });
    await seed(OTHER_WS, 'Other Workspace', { billType: 'Other-ws', sbu: 'S-other' }, otherWorkspaceId, otherPmId);
    for (const userId of [CARA, BEA, ABEL, ZED, MIA, TRAINEE, UNDER, EX]) {
      await prisma.credential.create({ data: { workspaceId, userId, passwordHash } });
    }

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, IdentityModule, DirectoryModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app, { trustProxy: '1' });
    await app.init();

    await clearAuthRateLimits(prisma, clientIp, counted());
    pm = await login(pmEmail);
    pm2 = await login(pm2Email);
    trainee = await login(TRAINEE);
  }, 60_000);

  afterAll(async () => {
    try {
      await clearAuthRateLimits(prisma, clientIp, [...counted(), ...createdIds]);
      const ids = [workspaceId, otherWorkspaceId].filter(Boolean);
      for (const ws of ids) {
        await prisma.notification.deleteMany({ where: { workspaceId: ws } });
        await prisma.authToken.deleteMany({ where: { workspaceId: ws } });
        await prisma.session.deleteMany({ where: { workspaceId: ws } });
        await prisma.credential.deleteMany({ where: { workspaceId: ws } });
        await prisma.membership.deleteMany({ where: { workspaceId: ws } });
        await prisma.team.deleteMany({ where: { workspaceId: ws } });
        await prisma.user.deleteMany({ where: { workspaceId: ws } });
      }
      for (const ws of ids) {
        await prisma.pm.deleteMany({ where: { workspaceId: ws } });
        await prisma.workspace.delete({ where: { id: ws } });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  describe('the All Users list', () => {
    it('returns the seven details on every row; the date is a plain day and what is not set is null', async () => {
      const { items } = await list(pm, 'resource=CENTRAL_RND&pageSize=50');
      const cara = items.find((i) => i.userId === CARA)!;
      expect(cara).toMatchObject({ expertise: 'Keep me', billType: 'Alpha', nonBilledSince: '2026-06-01', sbu: 'S2', plannedStatus: 'Continues on the portal', experience: '4 years', notes: 'Keep my notes' });
      const abel = items.find((i) => i.userId === ABEL)!;
      for (const key of DETAILS) expect(abel[key]).toBeNull();
    });

    it('lists only active Central R&D users of the PM workspace for resource=CENTRAL_RND', async () => {
      const { items } = await list(pm, 'resource=CENTRAL_RND&pageSize=50');
      expect(names(items)).toEqual(['Abel', 'Bea', 'Cara', 'Mia', 'Zed']); // default: by name; no archived user, no other workspace, no trainee
    });

    it('lets every PM of the workspace see the same rows', async () => {
      expect(names((await list(pm2, 'resource=CENTRAL_RND&pageSize=50')).items)).toEqual(['Abel', 'Bea', 'Cara', 'Mia', 'Zed']);
    });

    it('filters by bill type and by SBU: exact, upper/lower case and surrounding spaces do not matter', async () => {
      expect(names((await list(pm, 'resource=CENTRAL_RND&billType=alpha')).items)).toEqual(['Cara', 'Zed']);
      expect(names((await list(pm, `resource=CENTRAL_RND&billType=${encodeURIComponent('  ALPHA ')}`)).items)).toEqual(['Cara', 'Zed']);
      expect(names((await list(pm, 'resource=CENTRAL_RND&sbu=s1')).items)).toEqual(['Bea', 'Zed']);
      expect(names((await list(pm, 'resource=CENTRAL_RND&billType=ALPHA&sbu=s1')).items)).toEqual(['Zed']);
      expect((await list(pm, 'resource=CENTRAL_RND&billType=Alp')).total).toBe(0); // not a "contains"
    });

    it('treats _ and % in the filter as plain characters, never as wildcards', async () => {
      expect(names((await list(pm, 'billType=Non_billed')).items)).toEqual(['Under Score']); // not "NonXbilled"
      expect((await list(pm, `billType=${encodeURIComponent('%')}`)).total).toBe(0);
      expect((await list(pm, `billType=${encodeURIComponent('Non%')}`)).total).toBe(0);
      expect((await list(pm, `sbu=${encodeURIComponent('_1')}`)).total).toBe(0);
    });

    it('never shows an archived user or a user of another workspace, even with their exact value', async () => {
      expect((await list(pm, 'billType=Archived-only')).total).toBe(0);
      expect((await list(pm, 'sbu=S9')).total).toBe(0);
      expect((await list(pm, 'billType=Other-ws')).total).toBe(0);
      expect((await list(pm, 'sbu=S-other')).total).toBe(0);
    });

    it('sorts by bill type: ascending, descending, empty values last in both, ties by name', async () => {
      expect(names((await list(pm, 'resource=CENTRAL_RND&sort=billType')).items)).toEqual(['Cara', 'Zed', 'Bea', 'Abel', 'Mia']);
      expect(names((await list(pm, 'resource=CENTRAL_RND&sort=billType&dir=asc')).items)).toEqual(['Cara', 'Zed', 'Bea', 'Abel', 'Mia']);
      expect(names((await list(pm, 'resource=CENTRAL_RND&sort=billType&dir=desc')).items)).toEqual(['Bea', 'Cara', 'Zed', 'Abel', 'Mia']);
    });

    it('sorts by SBU the same way', async () => {
      expect(names((await list(pm, 'resource=CENTRAL_RND&sort=sbu')).items)).toEqual(['Bea', 'Zed', 'Cara', 'Mia', 'Abel']);
      expect(names((await list(pm, 'resource=CENTRAL_RND&sort=sbu&dir=desc')).items)).toEqual(['Cara', 'Mia', 'Bea', 'Zed', 'Abel']);
    });

    it('sorts by name by default and descending on request, the User ID breaking ties', async () => {
      expect(names((await list(pm, 'resource=CENTRAL_RND&sort=name&dir=desc')).items)).toEqual(['Zed', 'Mia', 'Cara', 'Bea', 'Abel']);
    });

    it('pages with ties without repeating or skipping a user, in both directions', async () => {
      for (const dir of ['asc', 'desc']) {
        const seen: string[] = [];
        for (const page of [1, 2, 3]) seen.push(...names((await list(pm, `resource=CENTRAL_RND&sort=billType&dir=${dir}&pageSize=2&page=${page}`)).items));
        const whole = names((await list(pm, `resource=CENTRAL_RND&sort=billType&dir=${dir}&pageSize=50`)).items);
        expect(seen).toEqual(whole);
        expect(new Set(seen).size).toBe(5);
      }
    });

    it('answers 400 for a repeated value, an unknown sort or an unknown direction', async () => {
      await call('get', '/directory/users?billType=a&billType=b', pm).expect(400);
      await call('get', '/directory/users?sbu=a&sbu=b', pm).expect(400);
      await call('get', '/directory/users?sort=email', pm).expect(400);
      await call('get', '/directory/users?sort=billType&dir=sideways', pm).expect(400);
    });

    it('is for PMs only', async () => {
      await call('get', '/directory/users?sort=billType').expect(401);
      await call('get', '/directory/users?sort=billType', trainee).expect(403);
    });
  });

  describe('GET /directory/users/central-rnd-values', () => {
    it('gives the distinct values of the active Central R&D users of the workspace, sorted, without empty ones', async () => {
      const res = await call('get', '/directory/users/central-rnd-values', pm).expect(200);
      // Not "Archived-only" (archived), "Trainee-only" / "Non_billed" (not Central R&D), "Other-ws" (another workspace).
      expect(res.body).toEqual({ billTypes: ['Alpha', 'Beta'], sbus: ['S1', 'S2'] });
    });

    it('is a route of its own, not a user called "central-rnd-values"', async () => {
      const res = await call('get', '/directory/users/central-rnd-values', pm).expect(200);
      expect(res.body).not.toHaveProperty('userId');
    });

    it('is for PMs only', async () => {
      await call('get', '/directory/users/central-rnd-values').expect(401);
      await call('get', '/directory/users/central-rnd-values', trainee).expect(403);
    });
  });

  describe('PATCH /directory/users/:userId/billing', () => {
    const billing = (userId: string, body: unknown, token = pm) => call('patch', `/directory/users/${encodeURIComponent(userId)}/billing`, token).send(body as object);

    it('changes ONLY the bill type and the non-billed date, and answers the updated profile', async () => {
      const res = await billing(CARA, { billType: '  Non-billed ', nonBilledSince: '2026-12-20', name: 'Hacked', notes: 'Hacked', expertise: 'Hacked', resource: 'SBU' }).expect(200);
      expect(res.body).toMatchObject({ userId: CARA, billType: 'Non-billed', nonBilledSince: '2026-12-20', name: 'Cara', resource: 'CENTRAL_RND', expertise: 'Keep me', notes: 'Keep my notes' });
      const row = await prisma.user.findUniqueOrThrow({ where: { userId: CARA } });
      expect(row).toMatchObject({ billType: 'Non-billed', name: 'Cara', resource: 'CENTRAL_RND', expertise: 'Keep me', notes: 'Keep my notes', sbu: 'S2', plannedStatus: 'Continues on the portal', experience: '4 years' });
      expect(row.nonBilledSince?.toISOString().slice(0, 10)).toBe('2026-12-20');
    });

    it('is open to every PM of the workspace', async () => {
      await billing(CARA, { billType: 'Billed', nonBilledSince: null }, pm2).expect(200);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: CARA } })).billType).toBe('Billed');
    });

    it('clears both with null or an empty text', async () => {
      const res = await billing(CARA, { billType: null, nonBilledSince: null }).expect(200);
      expect(res.body).toMatchObject({ billType: null, nonBilledSince: null });
      await billing(CARA, { billType: 'Billed', nonBilledSince: '2026-01-02' }).expect(200);
      expect((await billing(CARA, { billType: '   ', nonBilledSince: '' }).expect(200)).body).toMatchObject({ billType: null, nonBilledSince: null });
      await billing(CARA, { billType: 'Alpha', nonBilledSince: '2026-06-01' }).expect(200); // back to the start values
    });

    it('calculates Duration (Days) from the non-billed date to today in Asia/Dhaka: 0 for today, 16 for 16 days back, null with no date or a future date; it is never stored', async () => {
      const today = dhakaToday();
      const cara = await login(CARA);
      const seen = async (nonBilledSince: string | null) => {
        const patched = (await billing(CARA, { billType: 'Alpha', nonBilledSince }).expect(200)).body as { durationDays: number | null };
        const profile = (await call('get', `/directory/users/${CARA}`, pm).expect(200)).body as { durationDays: number | null };
        const mine = (await call('get', '/directory/me', cara).expect(200)).body as { durationDays: number | null };
        const row = (await list(pm, 'resource=CENTRAL_RND&pageSize=50')).items.find((i) => i.userId === CARA)!;
        const exported = ((await call('get', '/directory/export/users', pm).expect(200)).body as { rows: Item[] }).rows.find((r) => r.userId === CARA)!;
        // the same number everywhere the API sends the details
        expect([profile.durationDays, mine.durationDays, row.durationDays, exported.durationDays]).toEqual([patched.durationDays, patched.durationDays, patched.durationDays, patched.durationDays]);
        return patched.durationDays;
      };
      expect(await seen(today)).toBe(0);
      expect(await seen(dayShift(today, -16))).toBe(16);
      expect(await seen(dayShift(today, -1))).toBe(1);
      expect(await seen(null)).toBeNull();
      expect(await seen(dayShift(today, 1))).toBeNull();
      expect(await seen(dayShift(today, 30))).toBeNull();

      // nothing was stored: there is no duration column, and the date is the only value kept
      const columns = await prisma.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'User' AND column_name IN ('duration', 'durationDays', 'plannedStatus')`;
      expect(columns.map((c) => c.column_name)).toEqual(['plannedStatus']);

      await billing(CARA, { billType: 'Alpha', nonBilledSince: '2026-06-01' }).expect(200); // back to the start values
    });

    it('answers 400 for a missing key, a text that is too long, a value that is not text and a date that does not exist; nothing changes', async () => {
      await billing(CARA, { billType: 'Billed' }).expect(400);
      await billing(CARA, { nonBilledSince: null }).expect(400);
      await billing(CARA, {}).expect(400);
      await billing(CARA, { billType: 'x'.repeat(101), nonBilledSince: null }).expect(400);
      await billing(CARA, { billType: 5, nonBilledSince: null }).expect(400);
      await billing(CARA, { billType: 'Billed', nonBilledSince: '2026-02-30' }).expect(400);
      await billing(CARA, { billType: 'Billed', nonBilledSince: 'soon' }).expect(400);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: CARA } })).billType).toBe('Alpha');
    });

    it('answers 404 for a user of another workspace and for an unknown user, and changes nothing', async () => {
      await billing(OTHER_WS, { billType: 'Hacked', nonBilledSince: null }).expect(404);
      await billing('BS-NOPE', { billType: 'Hacked', nonBilledSince: null }).expect(404);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: OTHER_WS } })).billType).toBe('Other-ws');
    });

    it('answers 401 without a token and 403 for a trainee, and changes nothing', async () => {
      await call('patch', `/directory/users/${CARA}/billing`).send({ billType: 'Hacked', nonBilledSince: null }).expect(401);
      await billing(CARA, { billType: 'Hacked', nonBilledSince: null }, trainee).expect(403);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: CARA } })).billType).toBe('Alpha');
    });
  });

  describe('the PM profile, the user profile and the export', () => {
    it('shows the seven details on the PM profile page data', async () => {
      const res = await call('get', `/directory/users/${CARA}`, pm).expect(200);
      expect(res.body).toMatchObject({ userId: CARA, expertise: 'Keep me', billType: 'Alpha', nonBilledSince: '2026-06-01', sbu: 'S2', plannedStatus: 'Continues on the portal', experience: '4 years', notes: 'Keep my notes' });
    });

    it('lets the user read their own details, and nothing PM-side', async () => {
      const token = await login(CARA);
      const res = await call('get', '/directory/me', token).expect(200);
      expect(res.body).toMatchObject({ userId: CARA, expertise: 'Keep me', billType: 'Alpha', nonBilledSince: '2026-06-01', sbu: 'S2', plannedStatus: 'Continues on the portal', experience: '4 years', notes: 'Keep my notes' });
      for (const key of ['pmId', 'feedback', 'departureDate', 'resource']) expect(res.body).not.toHaveProperty(key);
    });

    it('does not let the user change them: PUT /directory/me keeps only the name and the bio', async () => {
      const token = await login(CARA);
      const res = await call('put', '/directory/me', token)
        .send({ name: 'Cara Renamed', bio: 'My bio', expertise: 'Everything', billType: 'Hacked', nonBilledSince: '2020-01-01', sbu: 'Hacked', plannedStatus: 'Hacked', duration: 'Hacked', durationDays: 999, experience: 'Hacked', notes: 'Hacked' })
        .expect(200);
      expect(res.body).toMatchObject({ name: 'Cara Renamed', bio: 'My bio', expertise: 'Keep me', billType: 'Alpha', notes: 'Keep my notes' });
      const row = await prisma.user.findUniqueOrThrow({ where: { userId: CARA } });
      expect(row).toMatchObject({ expertise: 'Keep me', billType: 'Alpha', sbu: 'S2', plannedStatus: 'Continues on the portal', experience: '4 years', notes: 'Keep my notes' });
      expect(row.nonBilledSince?.toISOString().slice(0, 10)).toBe('2026-06-01');
      await prisma.user.update({ where: { userId: CARA }, data: { name: 'Cara', bio: null } });
    });

    it('lets a user with no details read null for each', async () => {
      const res = await call('get', '/directory/me', trainee).expect(200);
      expect(res.body).toMatchObject({ userId: TRAINEE, expertise: null, notes: null });
    });

    it('does not let a user read or change the details of another user', async () => {
      await call('get', `/directory/users/${CARA}`, trainee).expect(403);
      await call('patch', `/directory/users/${CARA}/billing`, trainee).send({ billType: 'Hacked', nonBilledSince: null }).expect(403);
    });

    it('puts the seven details in the export, for every active user of the workspace only', async () => {
      const res = await call('get', '/directory/export/users', pm).expect(200);
      const rows = (res.body as { rows: Item[] }).rows;
      expect(rows.find((r) => r.userId === CARA)).toMatchObject({ expertise: 'Keep me', billType: 'Alpha', nonBilledSince: '2026-06-01', sbu: 'S2', plannedStatus: 'Continues on the portal', experience: '4 years', notes: 'Keep my notes' });
      const abel = rows.find((r) => r.userId === ABEL)!;
      for (const key of DETAILS) expect(abel[key]).toBeNull();
      expect(rows.some((r) => r.userId === ARCHIVED || r.userId === OTHER_WS)).toBe(false);
    });
  });

  describe('create a Central R&D user, as a PM would', () => {
    // The route only accepts "BS" and four digits, and a User ID is unique in the whole database: take a free one.
    const newId = () => {
      let userId = '';
      do userId = `BS9${String(randomInt(0, 1000)).padStart(3, '0')}`;
      while (createdIds.includes(userId));
      createdIds.push(userId);
      return userId;
    };
    const body = (userId: string, over: Record<string, unknown> = {}) => ({
      userId, name: 'New Central', email: `${userId.toLowerCase()}-${run.toLowerCase()}@example.test`, temporaryPassword: PASSWORD, position: 'BACKEND',
      attendanceMode: 'ONLINE', resource: 'CENTRAL_RND', onboardDate: '2026-01-05', teamIds: [teamId], ...over,
    });

    it('creates the user with the details and no departure date; the PM and the user read the same values back', async () => {
      const userId = newId();
      const created = await call('post', '/auth/accounts/trainees', pm)
        .send(body(userId, { expertise: '  Java, Spring ', billType: ' Billed ', nonBilledSince: '2026-11-30', sbu: 'SBU 5', plannedStatus: ' Moves to project Y ', experience: '5 years', notes: 'Line 1\nLine 2' }))
        .expect(201);
      expect(created.body).toMatchObject({ userId, resource: 'CENTRAL_RND', departureDate: null, active: true });

      const profile = await call('get', `/directory/users/${userId}`, pm).expect(200);
      expect(profile.body).toMatchObject({ departureDate: null, expertise: 'Java, Spring', billType: 'Billed', nonBilledSince: '2026-11-30', sbu: 'SBU 5', plannedStatus: 'Moves to project Y', experience: '5 years', notes: 'Line 1\nLine 2' });

      // Sign in with the temporary password, choose a new one, then read "my" details.
      const temp = (await call('post', '/auth/login').send({ identifier: userId, password: PASSWORD }).expect(200)).body as { accessToken: string };
      await call('post', '/auth/password/change', temp.accessToken).send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }).expect(200);
      const mine = await call('get', '/directory/me', await login(userId, NEW_PASSWORD)).expect(200);
      expect(mine.body).toMatchObject({ userId, expertise: 'Java, Spring', billType: 'Billed', nonBilledSince: '2026-11-30', sbu: 'SBU 5', plannedStatus: 'Moves to project Y', experience: '5 years', notes: 'Line 1\nLine 2' });
    });

    it('creates a Central R&D user with no details at all, and no departure date', async () => {
      const userId = newId();
      await call('post', '/auth/accounts/trainees', pm).send(body(userId, { departureDate: '' })).expect(201);
      const row = await prisma.user.findUniqueOrThrow({ where: { userId } });
      expect(row.departureDate).toBeNull();
      for (const key of DETAILS) expect(row[key]).toBeNull();
    });

    it('still needs a departure date for the other three types (400)', async () => {
      for (const resource of ['TRAINEE', 'INDUSTRIAL_ATTACHMENT', 'SBU']) {
        const userId = newId();
        await call('post', '/auth/accounts/trainees', pm).send(body(userId, { resource })).expect(400);
        await call('post', '/auth/accounts/trainees', pm).send(body(userId, { resource, departureDate: null })).expect(400);
        expect(await prisma.user.findUnique({ where: { userId } })).toBeNull();
      }
    });

    it('answers 400 for a detail over its limit or a date that does not exist, and creates nothing', async () => {
      for (const over of [{ expertise: 'x'.repeat(201) }, { notes: 'x'.repeat(2001) }, { billType: 'x'.repeat(101) }, { plannedStatus: 'x'.repeat(101) }, { nonBilledSince: '2026-02-30' }, { nonBilledSince: 'soon' }, { sbu: 7 }]) {
        const userId = newId();
        await call('post', '/auth/accounts/trainees', pm).send(body(userId, over)).expect(400);
        expect(await prisma.user.findUnique({ where: { userId } })).toBeNull();
      }
    });

    it('answers 403 for a trainee and 401 without a token', async () => {
      const userId = newId();
      await call('post', '/auth/accounts/trainees').send(body(userId)).expect(401);
      await call('post', '/auth/accounts/trainees', trainee).send(body(userId)).expect(403);
      expect(await prisma.user.findUnique({ where: { userId } })).toBeNull();
    });
  });

  describe('edit a user (PUT)', () => {
    const edit = (userId: string, over: Record<string, unknown> = {}) =>
      call('put', `/directory/users/${userId}`, pm).send({
        name: 'Edited', email: `${userId.toLowerCase()}-edited-${run.toLowerCase()}@example.test`, position: 'BACKEND', resource: 'CENTRAL_RND', attendanceMode: 'ONLINE',
        onboardDate: '2026-01-01', departureDate: null, teamIds: [teamId], ...over,
      });

    it('lets a Central R&D user lose the departure date, and leaves the details alone when none is sent', async () => {
      await prisma.user.update({ where: { userId: ZED }, data: { departureDate: new Date('2027-06-30') } });
      const res = await edit(ZED).expect(200);
      expect(res.body).toMatchObject({ userId: ZED, departureDate: null, billType: 'Alpha', sbu: 'S1' });
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: ZED } })).departureDate).toBeNull();
    });

    it('changes the details that are sent: text as written, null clears, the others stay', async () => {
      const res = await edit(ZED, { expertise: ' Rust ', billType: null, nonBilledSince: '2026-12-31', notes: '' }).expect(200);
      expect(res.body).toMatchObject({ expertise: 'Rust', billType: null, nonBilledSince: '2026-12-31', notes: null, sbu: 'S1' });
      await prisma.user.update({ where: { userId: ZED }, data: { billType: 'Alpha', expertise: null, nonBilledSince: null } });
    });

    it('saves Planned Status as written (trimmed), clears it with null, and ignores a duration or a Duration (Days) in the body', async () => {
      const saved = await edit(ZED, { plannedStatus: '  Moves to project Y in March ', duration: '6 months', durationDays: 40 }).expect(200);
      expect(saved.body).toMatchObject({ plannedStatus: 'Moves to project Y in March', durationDays: null });
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: ZED } })).plannedStatus).toBe('Moves to project Y in March');
      const cleared = await edit(ZED, { plannedStatus: null }).expect(200);
      expect(cleared.body).toMatchObject({ plannedStatus: null });
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: ZED } })).plannedStatus).toBeNull();
    });

    it('answers 400 for a detail over its limit or a date that does not exist, and changes nothing', async () => {
      const before = await prisma.user.findUniqueOrThrow({ where: { userId: ZED } });
      await edit(ZED, { name: 'Should not save', plannedStatus: 'x'.repeat(101) }).expect(400);
      await edit(ZED, { name: 'Should not save', nonBilledSince: '2026-04-31' }).expect(400);
      const after = await prisma.user.findUniqueOrThrow({ where: { userId: ZED } });
      expect(after.name).not.toBe('Should not save');
      expect(after).toEqual(before);
    });

    it('answers 400 "Choose a departure date." when a Central R&D user becomes another type with no date', async () => {
      const res = await edit(ZED, { resource: 'TRAINEE', departureDate: null }).expect(400);
      expect(res.body).toMatchObject({ message: 'Choose a departure date.' });
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: ZED } })).resource).toBe('CENTRAL_RND');
    });

    it('accepts the change to another type when a date comes with it', async () => {
      await prisma.user.update({ where: { userId: ZED }, data: { resource: 'CENTRAL_RND' } });
      await edit(ZED, { resource: 'SBU', departureDate: '2030-01-01' }).expect(200);
      expect(await prisma.user.findUniqueOrThrow({ where: { userId: ZED } })).toMatchObject({ resource: 'SBU' });
      await prisma.user.update({ where: { userId: ZED }, data: { resource: 'CENTRAL_RND', departureDate: null } });
    });

    it('keeps the old rule for the other types: a trainee who has a date cannot lose it', async () => {
      await prisma.user.update({ where: { userId: TRAINEE }, data: { departureDate: new Date('2030-01-01') } });
      const res = await edit(TRAINEE, { resource: 'TRAINEE', departureDate: null }).expect(400);
      expect(res.body).toMatchObject({ message: 'Choose a departure date.' });
    });
  });

  describe('the nightly job, on the real database', () => {
    it('archives a user whose date has passed and never one with no departure date', async () => {
      // `now` is in the year 2000, so only the user made for this test (departure 1999) is "past"; nobody else's data can be touched.
      await seed(JOB_GONE, 'Gone', { resource: 'TRAINEE', onboardDate: new Date('1999-01-01'), departureDate: new Date('1999-12-01') });
      const before = await prisma.user.count({ where: { workspaceId, archivedAt: null, departureDate: null } });
      expect(before).toBeGreaterThan(0); // Cara, Bea, Abel, Zed, Mia and the users created above have no departure date

      const first = await archiveDepartedUsers(prisma, new Date('2000-06-01T00:00:00Z'));
      expect(first.archived).toBe(1);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: JOB_GONE } })).archivedAt).not.toBeNull();

      expect(await prisma.user.count({ where: { workspaceId, archivedAt: null, departureDate: null } })).toBe(before);
      expect((await archiveDepartedUsers(prisma, new Date('2000-06-01T00:00:00Z'))).archived).toBe(0);
    });
  });
});
