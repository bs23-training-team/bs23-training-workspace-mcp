/**
 * The user upload over HTTP against REAL PostgreSQL (the unit tests use a mocked Prisma): an .xlsx and a .csv of fake users are
 * previewed (nothing is saved), corrected rows are saved in one transaction, and a second save of the same IDs updates instead of
 * failing. It checks the rows the save wrote (users, memberships, credentials, notices), that the temporary password in the email is
 * the one whose hash was stored, that Duration (Days) comes out of the existing list endpoint, and that a failure in the middle of
 * the transaction leaves nothing behind.
 *
 * The second half is the MONTHLY upload of one user type (ADR-0018): a Central R&D file with only Employee ID, name and email gets defaults and
 * an incomplete mark; a second "month" lists the users missing from the file, and a save keeps or archives them in the same transaction.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 * It writes rows only inside its own two workspaces and removes them at the end. The migrations must already be applied.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes pnpm --filter api test:e2e
 *
 * All names, emails and IDs are made up here.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { configureApp } from '../../src/config/configure-app.js';
import { DirectoryModule } from '../../src/modules/directory/directory.module.js';
import { IdentityModule } from '../../src/modules/identity/identity.module.js';
import { MailService } from '../../src/modules/identity/mail.service.js';
import { DEFAULT_POSITION_NAME } from '../../src/modules/identity/user-import/row-checker.js';
import { hashPassword, verifyPassword } from '../../src/modules/identity/password.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { clearAuthRateLimits, uniqueClientIp } from '../support/auth-rate-limit-fixture.js';
import { makeZip } from '../support/make-zip.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The user upload e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

const PASSWORD = `Pw-${randomBytes(6).toString('hex')}-1a`;

type Cell = ExcelJS.CellValue;
type Problem = { field: string; message: string };
type Preview = {
  columns: { matched: { heading: string; field: string }[]; unknown: string[]; ignored: string[] };
  rows: { rowNumber: number; action: 'create' | 'update' | 'skip'; values: Record<string, unknown>; current?: Record<string, unknown>; errors: Problem[]; warnings: Problem[]; autoFilled: string[] }[];
  summary: { total: number; create: number; update: number; withErrors: number; skip: number; withWarnings: number };
  missing?: { userId: string; name: string; email: string; billType: string | null; sbu: string | null; nonBilledSince: string | null }[];
};
type Mail = { to: string; subject: string; text: string };

describe.skipIf(!url)('The user upload over HTTP against PostgreSQL', () => {
  const run = randomUUID().slice(0, 8).toLowerCase();
  const pmId = `PM-${run}`.toUpperCase();
  const pmEmail = `pm-${run}@example.test`;
  const userEmail = `trainee-${run}@example.test`;
  const traineeId = `BS-${run.toUpperCase()}-T1`;
  const email = (tag: string) => `test.${tag}.${run}@example.test`;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let alphaId: string;
  let betaId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let pm: string;
  let trainee: string;
  const clientIp = uniqueClientIp();
  const mails: Mail[] = [];
  /** An address that the fake mail transport refuses to deliver to. */
  const bounce = email('bounce');

  // IDs of the form BS and four digits that are free in this database (the new ones, and the ones of the existing users).
  // Never BS9000 to BS9999: `directory-central-rnd.e2e-spec.ts` picks its own IDs there at random, without asking the database, and the two files run at the same time.
  const taken = new Set<string>();
  const freeId = async () => {
    for (;;) {
      const id = `BS${randomInt(1000, 9000)}`;
      if (taken.has(id)) continue;
      taken.add(id);
      if (!(await prisma.user.findUnique({ where: { userId: id } })) && !(await prisma.pm.findUnique({ where: { pmId: id } }))) return id;
    }
  };
  /** `count` IDs that are free in this database, found with two queries for each round instead of two for each ID. */
  const freeIds = async (count: number) => {
    const picked: string[] = [];
    while (picked.length < count) {
      const candidates = [...new Set(Array.from({ length: count * 2 }, () => `BS${randomInt(1000, 9000)}`))].filter((id) => !taken.has(id));
      const used = new Set([
        ...(await prisma.user.findMany({ where: { userId: { in: candidates } }, select: { userId: true } })).map((u) => u.userId),
        ...(await prisma.pm.findMany({ where: { pmId: { in: candidates } }, select: { pmId: true } })).map((p) => p.pmId),
      ]);
      for (const id of candidates) {
        if (picked.length < count && !used.has(id)) {
          taken.add(id);
          picked.push(id);
        }
      }
    }
    return picked;
  };
  let NEW_ONE: string, NEW_CENTRAL: string, NEW_BOUNCE: string, NEW_ROLLBACK: string, EXISTING: string, CENTRAL_EXISTING: string, ARCHIVED: string, OTHER_WS: string, PM_ID: string;

  const dhakaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const dayShift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

  const call = (method: 'get' | 'post' | 'put', path: string, token?: string) => {
    const r = request(app.getHttpServer())[method](path).set('X-Forwarded-For', clientIp);
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  const login = async (identifier: string, password = PASSWORD) =>
    ((await call('post', '/auth/login').send({ identifier, password }).expect(200)).body as { accessToken: string }).accessToken;

  async function xlsx(rows: Cell[][]): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Users');
    rows.forEach((values, r) => values.forEach((value, c) => void (sheet.getCell(r + 1, c + 1).value = value)));
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }
  const csvText = (rows: string[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(',')).join('\n') + '\n';
  const preview = async (file: Buffer, name: string, token = pm) =>
    (await call('post', '/auth/accounts/imports/preview', token).attach('file', file, name).expect(200)).body as Preview;
  /** The preview of a file for ONE user type (the monthly upload): the type goes in a form field next to the file. */
  const previewType = async (file: Buffer, name: string, userType: string) =>
    (await call('post', '/auth/accounts/imports/preview', pm).field('userType', userType).attach('file', file, name).expect(200)).body as Preview;
  const save = (rows: Record<string, unknown>[], token = pm, more: Record<string, unknown> = {}) => call('post', '/auth/accounts/imports', token).send({ rows, ...more });
  const counts = async () => ({
    users: await prisma.user.count({ where: { workspaceId } }),
    credentials: await prisma.credential.count({ where: { workspaceId } }),
    memberships: await prisma.membership.count({ where: { workspaceId } }),
    notifications: await prisma.notification.count({ where: { workspaceId } }),
  });
  const seed = (userId: string, name: string, extra: Record<string, unknown> = {}, ws = workspaceId, owner = pmId) =>
    prisma.user.create({
      data: {
        userId, workspaceId: ws, pmId: owner, name, email: `${userId.toLowerCase()}.${run}@example.test`, emailVerified: true, resource: 'TRAINEE', position: 'BACKEND',
        attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), departureDate: new Date('2027-12-31'), mustChangePassword: false, ...extra,
      },
    });
  const HEAD = ['Employee ID', 'Employee Name', 'Email', 'Position', 'Attendance Mode', 'User Type', 'Onboarding Date', 'Departure Date', 'Teams', 'Expertise', 'Bill Type', 'Non-Billed Date', 'SBU', 'Planned Status', 'Duration (Days)', 'Yrs of Experience', 'Note', 'Favourite colour'];

  beforeAll(async () => {
    const config = new ConfigService({
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
      JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000',
      MAIL_PROVIDER: 'disabled',
    });
    prisma = new PrismaService(config);
    workspaceId = (await prisma.workspace.create({ data: { name: 'User upload e2e', slug: `import-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'User upload e2e other', slug: `import-o-${run}` } })).id;
    [NEW_ONE, NEW_CENTRAL, NEW_BOUNCE, NEW_ROLLBACK, EXISTING, CENTRAL_EXISTING, ARCHIVED, OTHER_WS, PM_ID] = [await freeId(), await freeId(), await freeId(), await freeId(), await freeId(), await freeId(), await freeId(), await freeId(), await freeId()];

    const passwordHash = await hashPassword(PASSWORD);
    await prisma.pm.create({ data: { pmId, workspaceId, name: 'Test PM', email: pmEmail, emailVerified: true } });
    await prisma.credential.create({ data: { workspaceId, pmId, passwordHash } });
    // a PM whose ID looks like a user ID, and a PM of the other workspace
    await prisma.pm.create({ data: { pmId: PM_ID, workspaceId, name: 'Test PM Two', email: email('pm2'), emailVerified: true } });
    alphaId = (await prisma.team.create({ data: { workspaceId, name: `Team Alpha ${run}`, pmId } })).id;
    betaId = (await prisma.team.create({ data: { workspaceId, name: `Team Beta ${run}`, pmId } })).id;
    await prisma.team.create({ data: { workspaceId: otherWorkspaceId, name: `Team Gamma ${run}`, pmId: PM_ID } });

    await seed(traineeId, 'Test Trainee', {}).then(async (u) => {
      await prisma.credential.create({ data: { workspaceId, userId: u.userId, passwordHash } });
      await prisma.user.update({ where: { userId: u.userId }, data: { email: userEmail } });
    });
    await seed(EXISTING, 'Test Existing', { expertise: 'Keep my expertise', notes: 'Keep my notes', billType: 'Billed', sbu: 'SBU 1', experience: '4 years', plannedStatus: 'Old plan' });
    await prisma.membership.create({ data: { workspaceId, teamId: alphaId, userId: EXISTING } });
    await seed(CENTRAL_EXISTING, 'Test Central Existing', { resource: 'CENTRAL_RND', departureDate: null });
    await seed(ARCHIVED, 'Test Archived', { archivedAt: new Date('2026-02-01') });
    await seed(OTHER_WS, 'Test Other Workspace', {}, otherWorkspaceId, PM_ID);

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, IdentityModule, DirectoryModule],
    })
      .overrideProvider(ConfigService)
      .useValue(config)
      .overrideProvider(PrismaService)
      .useValue(prisma)
      // The mail transport is a recorder: it keeps what would be sent and refuses one address.
      .overrideProvider(MailService)
      .useValue({
        isEnabled: () => true,
        send: async (message: Mail) => {
          mails.push(message);
          return { delivered: message.to !== bounce, transport: 'recorder' };
        },
      })
      .compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app, { trustProxy: '1' });
    await app.init();

    await clearAuthRateLimits(prisma, clientIp, [pmEmail, userEmail]);
    pm = await login(pmEmail);
    trainee = await login(traineeId);
  }, 60_000);

  beforeEach(async () => {
    mails.length = 0;
    await clearAuthRateLimits(prisma, clientIp, [pmEmail, userEmail, email('one'), email('central')]);
  });

  afterAll(async () => {
    try {
      const ids = [workspaceId, otherWorkspaceId].filter(Boolean);
      await clearAuthRateLimits(prisma, clientIp, [pmEmail, userEmail, email('one'), email('central')]);
      for (const ws of ids) {
        await prisma.notification.deleteMany({ where: { workspaceId: ws } });
        await prisma.feedbackVersion.deleteMany({ where: { workspaceId: ws } });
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

  describe('who may upload', () => {
    it('refuses a user who is not a PM (403) and a request with no sign-in (401), on both routes', async () => {
      const file = Buffer.from('Employee ID\nBS1001\n');
      await call('post', '/auth/accounts/imports/preview', trainee).attach('file', file, 'a.csv').expect(403);
      await call('post', '/auth/accounts/imports/preview').attach('file', file, 'a.csv').expect(401);
      await save([{ rowNumber: 2, userId: 'BS1001' }], trainee).expect(403);
      await call('post', '/auth/accounts/imports').send({ rows: [{ rowNumber: 2, userId: 'BS1001' }] }).expect(401);
    });
  });

  describe('preview', () => {
    const today = dhakaToday();
    const sixteenDaysAgo = dayShift(today, -16);
    const future = dayShift(today, 200);

    async function mixedFile() {
      return xlsx([
        HEAD,
        // a new trainee: dates as real date cells, two teams, a number cell for the experience
        [NEW_ONE, 'Test User One', email('one').toUpperCase(), 'Full Stack', 'online', 'Trainee', new Date(Date.UTC(2026, 11, 1)), ddmmyyyy(future), `Team Alpha ${run}, team-beta ${run}`, 'Node.js', 'Billed', undefined, 'SBU 1', 'Next project', 99, 3.5, '=1+1', 'blue'],
        // a new Central R&D user: no departure date, and a non-billed date 16 days ago
        [NEW_CENTRAL, 'Test User Central', email('central'), 'Backend', 'Physical', 'Central R&D', '1/12/2026', undefined, undefined, undefined, undefined, ddmmyyyy(sixteenDaysAgo), undefined, 'Continues', undefined, undefined, undefined, undefined],
        // an update: only the ID and the Planned Status and a team
        [EXISTING, undefined, undefined, undefined, undefined, undefined, undefined, undefined, `Team Beta ${run}`, undefined, undefined, undefined, undefined, 'New plan', undefined, undefined, undefined, undefined],
        // rows with problems
        [await freeId(), 'Test Bad Email', 'not-an-email', 'Backend', 'Online', 'Trainee', '2026-12-01', future, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined],
        [await freeId(), 'Test Bad Dates', email('dates'), 'Data Scientist', 'Hybrid', 'Trainee', '31/02/2026', 'soon', `Team Nowhere`, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined],
        [ARCHIVED, 'Test Archived Renamed'],
        [PM_ID, 'Test Takes A PM ID', email('pmid'), 'Backend', 'Online', 'Trainee', '2026-12-01', future],
        [OTHER_WS, 'Test Takes Other Workspace ID', email('otherws'), 'Backend', 'Online', 'Trainee', '2026-12-01', future],
        [NEW_ONE, 'Test Same ID Again', email('again'), 'Backend', 'Online', 'Trainee', '2026-12-01', future],
        [undefined, 'Test No ID'],
        [], // an empty row is skipped
      ]);
    }

    it('reads an .xlsx, matches the headings, checks every row and saves nothing', async () => {
      const before = await counts();
      const answer = await preview(await mixedFile(), 'users.xlsx');

      expect(answer.columns.unknown).toEqual(['Favourite colour']);
      expect(answer.columns.ignored).toEqual(['Duration (Days)']);
      expect(answer.columns.matched.map((m) => m.field)).toEqual(['userId', 'name', 'email', 'position', 'attendanceMode', 'resource', 'onboardDate', 'departureDate', 'teams', 'expertise', 'billType', 'nonBilledSince', 'sbu', 'plannedStatus', 'experience', 'notes']);
      // Only a new user who cannot be added is an error. A row the rules skip (no ID, archived, ID of a PM or another workspace) is "skip".
      expect(answer.summary).toEqual({ total: 10, create: 5, update: 1, withErrors: 4, skip: 4, withWarnings: 5 });
      expect(answer.rows.map((r) => r.rowNumber)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

      const [one, central, update, badEmail, badDates, archived, pmRow, otherRow, again, noId] = answer.rows;
      expect(one!.errors.map((e) => e.message)).toEqual(['This Employee ID is used more than once in the file.']);
      expect(one).toMatchObject({ action: 'create' });
      expect(one!.values).toMatchObject({ userId: NEW_ONE, email: email('one'), position: 'FULLSTACK', attendanceMode: 'ONLINE', resource: 'TRAINEE', onboardDate: '2026-12-01', departureDate: future, experience: '3.5', notes: '=1+1' });
      expect((one!.values.teams as { name: string }[]).map((t) => t.name)).toEqual([`Team Alpha ${run}`, `Team Beta ${run}`]);
      expect(central).toMatchObject({ action: 'create', errors: [] });
      expect(central!.values).toMatchObject({ resource: 'CENTRAL_RND', departureDate: null, onboardDate: '2026-12-01', nonBilledSince: sixteenDaysAgo, plannedStatus: 'Continues' });
      expect(update).toMatchObject({ action: 'update', errors: [] });
      expect(update!.values).toMatchObject({ userId: EXISTING, name: null, plannedStatus: 'New plan' });
      expect(update!.current).toMatchObject({ userId: EXISTING, name: 'Test Existing', expertise: 'Keep my expertise', plannedStatus: 'Old plan', onboardDate: '2026-01-01' });
      expect((update!.current!.teams as { id: string }[]).map((t) => t.id)).toEqual([alphaId]);
      expect(badEmail!.errors).toEqual([{ field: 'email', message: 'Enter a valid email address.' }]);
      // a new trainee whose departure date cannot be read is the only thing that blocks this row; everything else is a warning with a default
      expect(badDates!.errors.map((e) => e.field)).toEqual(['departureDate']);
      // (the departure date is also a warning: "was not understood", which is why the cell counts as empty and the row is blocked)
      expect(badDates!.warnings.map((w) => w.field).sort()).toEqual(['attendanceMode', 'departureDate', 'onboardDate', 'position', 'teams']);
      expect(badDates!.autoFilled).toEqual(['position', 'attendanceMode', 'onboardDate']);
      expect(archived).toMatchObject({ action: 'skip', errors: [], warnings: [{ field: 'userId', message: 'This user is archived. Activate them first. This row is skipped.' }] });
      expect(pmRow).toMatchObject({ action: 'skip', errors: [], warnings: [{ field: 'userId', message: 'This ID is already used. This row is skipped.' }] });
      expect(otherRow!.warnings).toEqual(pmRow!.warnings);
      expect(JSON.stringify(otherRow)).not.toContain('Test Other Workspace');
      expect(again!.errors.map((e) => e.message)).toContain('This Employee ID is used more than once in the file.');
      expect(noId).toMatchObject({ action: 'skip', errors: [], warnings: [{ field: 'userId', message: 'Employee ID is missing. This row is skipped.' }] });
      expect(answer.missing).toBeUndefined(); // no user type chosen: the answer is the one the screen of PR #76 reads

      expect(await counts()).toEqual(before);
      expect(mails).toEqual([]);
    });

    it('reads the same rows from a .csv (with a BOM) as text, keeping the written text of every cell', async () => {
      const csv = Buffer.concat([
        Buffer.from([0xef, 0xbb, 0xbf]),
        Buffer.from(csvText([
          ['employee id', 'Employee Name', 'Email Address', 'Position', 'Attendance', 'Resource', 'Joining Date', 'Departure Date', 'Team', 'Yrs of Experience', 'Note'],
          [await freeId(), 'Test User Csv', email('csv'), 'QA', 'Physical', 'SBU', '01-12-2026', '2027-06-30', `Team Alpha ${run}`, '3.50', 'line one\nline two, "quoted"'],
          [EXISTING, '', '', '', '', '', '', '', '', '', ''],
        ])),
      ]);
      const answer = await preview(csv, 'users.csv');
      expect(answer.summary).toEqual({ total: 2, create: 1, update: 1, withErrors: 0, skip: 0, withWarnings: 0 });
      expect(answer.rows[0]!.values).toMatchObject({ position: 'QA', resource: 'SBU', onboardDate: '2026-12-01', experience: '3.50', notes: 'line one\nline two, "quoted"' });
      expect(answer.rows[1]!.errors).toEqual([]);
    });

    it('refuses a file that is not an .xlsx or .csv, and a file over 5 MB', async () => {
      const wrong = await call('post', '/auth/accounts/imports/preview', pm).attach('file', Buffer.from('%PDF-1.4'), 'users.pdf').expect(400);
      expect(wrong.body.message).toBe('Upload an .xlsx or .csv file.');
      const renamed = await call('post', '/auth/accounts/imports/preview', pm).attach('file', await xlsx([['Employee ID'], ['BS1001']]), 'users.csv').expect(400);
      expect(renamed.body.message).toBe('Upload an .xlsx or .csv file.');
      const big = await call('post', '/auth/accounts/imports/preview', pm).attach('file', Buffer.alloc(5 * 1024 * 1024 + 1024, 0x61), 'users.csv').expect(413);
      expect(big.body.message).toBe('The file is larger than 5 MB.');
    });

    it('refuses an .xlsx that unpacks to more than 50 MB or has more than 1,000 parts (400), and reads a corrupt zip as a wrong file', async () => {
      const refuse = (file: Buffer) => call('post', '/auth/accounts/imports/preview', pm).attach('file', file, 'users.xlsx').expect(400);
      const tooBig = makeZip([{ name: 'xl/worksheets/sheet1.xml', data: Buffer.from('x'), declaredSize: 50 * 1024 * 1024 + 1 }]);
      expect((await refuse(tooBig)).body.message).toBe('The file is too large when unpacked. Split it into smaller files.');
      const tooMany = makeZip(Array.from({ length: 1001 }, (_, i) => ({ name: `part-${i}.xml`, data: Buffer.from('x') })));
      expect((await refuse(tooMany)).body.message).toBe('The file is too large when unpacked. Split it into smaller files.');
      const real = await xlsx([['Employee ID'], ['BS1001']]);
      expect((await refuse(real.subarray(0, real.length - 40))).body.message).toBe('Upload an .xlsx or .csv file.');
      const fine = await preview(real, 'users.xlsx');
      expect(fine.summary.total).toBe(1);
    });
  });

  describe('save', () => {
    const today = dhakaToday();
    const future = dayShift(today, 200);
    const sixteenDaysAgo = dayShift(today, -16);

    it('saves nothing while any row still has a problem (400 with the rows), however many rows are fine', async () => {
      const before = await counts();
      const res = await save([
        { rowNumber: 2, userId: NEW_ONE, name: 'Test User One', email: email('one'), position: 'BACKEND', attendanceMode: 'ONLINE', resource: 'TRAINEE', onboardDate: '2026-12-01', departureDate: future },
        { rowNumber: 3, userId: NEW_BOUNCE, name: 'Test User Bounce', email: 'broken', position: 'BACKEND', attendanceMode: 'ONLINE', resource: 'TRAINEE', onboardDate: '2026-12-01', departureDate: future },
        { rowNumber: 4, userId: EXISTING, plannedStatus: 'Should not be saved' },
      ]).expect(400);
      expect(res.body.rows).toEqual([{ rowNumber: 3, errors: [{ field: 'email', message: 'Enter a valid email address.' }] }]);
      expect(await counts()).toEqual(before);
      expect((await prisma.user.findUnique({ where: { userId: EXISTING } }))!.plannedStatus).toBe('Old plan');
      expect(mails).toEqual([]);
    });

    it('creates the new users like Add user does, updates the existing ones, keeps every empty cell, and emails the new users', async () => {
      const rows = [
        { rowNumber: 2, userId: NEW_ONE, name: 'Test User One', email: email('one'), position: 'FULLSTACK', attendanceMode: 'ONLINE', resource: 'TRAINEE', onboardDate: '2026-12-01', departureDate: future, teamIds: [alphaId, betaId], expertise: 'Node.js', plannedStatus: 'Next project', experience: '3.5', notes: '=1+1' },
        { rowNumber: 3, userId: NEW_CENTRAL, name: 'Test User Central', email: email('central'), position: 'BACKEND', attendanceMode: 'PHYSICAL', resource: 'CENTRAL_RND', onboardDate: '2026-12-01', nonBilledSince: sixteenDaysAgo, plannedStatus: 'Continues' },
        { rowNumber: 4, userId: NEW_BOUNCE, name: 'Test User Bounce', email: bounce, position: 'QA', attendanceMode: 'ONLINE', resource: 'SBU', onboardDate: '2026-12-01', departureDate: future },
        { rowNumber: 5, userId: EXISTING, plannedStatus: 'New plan', teamIds: [betaId], name: '', expertise: null },
      ];
      const before = await counts();
      const res = await save(rows).expect(201);
      expect(res.body).toEqual({ created: 3, updated: 1, skipped: 0, archived: 0, emailNotSent: [{ userId: NEW_BOUNCE, name: 'Test User Bounce' }] });
      expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);
      expect(res.headers['cache-control']).toBe('no-store');

      // users: owner and workspace from the signed-in PM, a password change is required, the date is the day
      const one = await prisma.user.findUniqueOrThrow({ where: { userId: NEW_ONE } });
      expect(one).toMatchObject({ workspaceId, pmId, name: 'Test User One', email: email('one'), position: 'FULLSTACK', attendanceMode: 'ONLINE', resource: 'TRAINEE', mustChangePassword: true, emailVerified: true, archivedAt: null, expertise: 'Node.js', plannedStatus: 'Next project', experience: '3.5', notes: '=1+1' });
      expect(one.onboardDate.toISOString().slice(0, 10)).toBe('2026-12-01');
      expect(one.departureDate!.toISOString().slice(0, 10)).toBe(future);
      expect(one.autoFilledFields).toEqual([]); // every cell was filled: nothing got a default
      const central = await prisma.user.findUniqueOrThrow({ where: { userId: NEW_CENTRAL } });
      expect(central).toMatchObject({ resource: 'CENTRAL_RND', departureDate: null, plannedStatus: 'Continues' });

      // memberships, credentials and the notice of every new user
      const teamsOf = async (userId: string) => (await prisma.membership.findMany({ where: { userId }, select: { teamId: true, leftAt: true } })).map((m) => m.teamId).sort();
      expect(await teamsOf(NEW_ONE)).toEqual([alphaId, betaId].sort());
      expect(await teamsOf(NEW_CENTRAL)).toEqual([]);
      const after = await counts();
      expect(after.users - before.users).toBe(3);
      expect(after.credentials - before.credentials).toBe(3);
      expect(after.memberships - before.memberships).toBe(3); // two for NEW_ONE, one for EXISTING (Beta)
      expect(after.notifications - before.notifications).toBe(3);
      const notice = await prisma.notification.findFirstOrThrow({ where: { userId: NEW_ONE } });
      expect(notice).toMatchObject({ workspaceId, category: 'Account security', title: 'Your account was created', link: '/change-password' });
      expect(notice.message).toBe(`Your account was created by ${pmId}. Sign in with your user ID and temporary password, then choose a new password.`);

      // the existing user: only the filled cells changed, nothing was cleared, the team was joined and the old team kept
      const existing = await prisma.user.findUniqueOrThrow({ where: { userId: EXISTING } });
      expect(existing).toMatchObject({ name: 'Test Existing', expertise: 'Keep my expertise', notes: 'Keep my notes', billType: 'Billed', sbu: 'SBU 1', experience: '4 years', plannedStatus: 'New plan', position: 'BACKEND', resource: 'TRAINEE' });
      expect(await teamsOf(EXISTING)).toEqual([alphaId, betaId].sort());

      // the emails: one for each new user, never for the existing user, and the password in each is the one whose hash is stored
      expect(mails.map((m) => m.to).sort()).toEqual([email('one'), email('central'), bounce].sort());
      expect(mails.every((m) => m.subject === 'Your BS23 Training Workspace account')).toBe(true);
      for (const [userId, to] of [[NEW_ONE, email('one')], [NEW_CENTRAL, email('central')], [NEW_BOUNCE, bounce]] as const) {
        const mail = mails.find((m) => m.to === to)!;
        const password = /Temporary password: (\S+)/.exec(mail.text)![1]!;
        expect(mail.text).toContain(`Account ID: ${userId}`);
        const credential = await prisma.credential.findUniqueOrThrow({ where: { userId } });
        expect(await verifyPassword(password, credential.passwordHash)).toBe(true);
        expect(credential.passwordHash).not.toContain(password);
      }
      expect(new Set(mails.map((m) => /Temporary password: (\S+)/.exec(m.text)![1])).size).toBe(3);

      // the new user can sign in with the password from the email, and must change it
      const password = /Temporary password: (\S+)/.exec(mails.find((m) => m.to === email('one'))!.text)![1]!;
      const signedIn = await call('post', '/auth/login').send({ identifier: NEW_ONE, password }).expect(200);
      expect(signedIn.body.user).toMatchObject({ id: NEW_ONE, role: 'USER' });
      expect(signedIn.body.user.mustChangePassword ?? signedIn.body.mustChangePassword).toBe(true);
    });

    it('Duration (Days) of the new Central R&D user comes out of the existing list endpoint: 16 days, and none without a date', async () => {
      const list = (await call('get', '/directory/users?resource=CENTRAL_RND&pageSize=50', pm).expect(200)).body as { items: { userId: string; durationDays: number | null; plannedStatus: string | null; nonBilledSince: string | null }[] };
      const central = list.items.find((i) => i.userId === NEW_CENTRAL)!;
      expect(central).toMatchObject({ durationDays: 16, nonBilledSince: sixteenDaysAgo, plannedStatus: 'Continues' });
      expect(list.items.find((i) => i.userId === CENTRAL_EXISTING)!.durationDays).toBeNull();
    });

    it('a second save of the same IDs updates the users instead of failing, and sends no second email', async () => {
      mails.length = 0;
      const before = await counts();
      const res = await save([
        { rowNumber: 2, userId: NEW_ONE, plannedStatus: 'Second plan', name: 'Test User One Renamed' },
        { rowNumber: 3, userId: NEW_CENTRAL, notes: 'A note' },
      ]).expect(201);
      expect(res.body).toEqual({ created: 0, updated: 2, skipped: 0, archived: 0, emailNotSent: [] });
      expect(await counts()).toEqual(before);
      expect(mails).toEqual([]);
      expect(await prisma.user.findUniqueOrThrow({ where: { userId: NEW_ONE } })).toMatchObject({ name: 'Test User One Renamed', plannedStatus: 'Second plan', expertise: 'Node.js', notes: '=1+1' });
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: NEW_CENTRAL } })).notes).toBe('A note');
    });

    it('applies the rules of Edit user to an update, but a value that breaks one is a WARNING: it is not applied, the rest of the row is, and the save goes on', async () => {
      const rows = [
        { rowNumber: 2, userId: EXISTING, departureDate: '2026-01-01', notes: 'Saved note' },
        { rowNumber: 3, userId: NEW_ONE, email: email('central') },
      ];
      // the preview says which values will not be applied
      const csv = Buffer.from(csvText([
        ['Employee ID', 'Departure Date', 'Note', 'Email'],
        [EXISTING, '01/01/2026', 'Saved note', ''],
        [NEW_ONE, '', '', email('central')],
      ]));
      const answer = await preview(csv, 'users.csv');
      expect(answer.rows.map((r) => r.action)).toEqual(['update', 'update']);
      expect(answer.rows.map((r) => r.errors)).toEqual([[], []]);
      expect(answer.rows[0]!.warnings).toEqual([{ field: 'departureDate', message: 'The departure date must be after the onboarding date. The departure date was not changed.' }]);
      expect(answer.rows[1]!.warnings).toEqual([{ field: 'email', message: 'Email is already used by another account. The current email was kept.' }]);

      const res = await save(rows).expect(201);
      expect(res.body).toEqual({ created: 0, updated: 2, skipped: 0, archived: 0, emailNotSent: [] });
      const existing = await prisma.user.findUniqueOrThrow({ where: { userId: EXISTING } });
      expect(existing.departureDate!.toISOString().slice(0, 10)).toBe('2027-12-31'); // kept
      expect(existing.notes).toBe('Saved note'); // the value that was fine was applied
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: NEW_ONE } })).email).toBe(email('one')); // kept
    });

    it('rolls the whole save back when a write fails in the middle of the transaction', async () => {
      const before = await counts();
      // The new users are written first; the update of the existing user then fails in the database (a text may not hold a NUL byte).
      const res = await save([
        { rowNumber: 2, userId: NEW_ROLLBACK, name: 'Test User Rollback', email: email('rollback'), position: 'BACKEND', attendanceMode: 'ONLINE', resource: 'TRAINEE', onboardDate: '2026-12-01', departureDate: future, teamIds: [alphaId] },
        { rowNumber: 3, userId: EXISTING, plannedStatus: 'Breaks\u0000the update' },
      ]);
      expect(res.status).toBe(500);
      expect(res.body.message).toBe('The upload could not be saved. Nothing was saved.');
      expect(JSON.stringify(res.body)).not.toMatch(/rollback|NUL|0x00|passwordHash/i);
      expect(await prisma.user.findUnique({ where: { userId: NEW_ROLLBACK } })).toBeNull();
      expect(await prisma.credential.findUnique({ where: { userId: NEW_ROLLBACK } })).toBeNull();
      expect(await counts()).toEqual(before);
      expect(mails).toEqual([]);
    });

    it('takes the workspace and the owner from the signed-in PM, never from the rows', async () => {
      const id = await freeId();
      await save([{ rowNumber: 2, userId: id, name: 'Test User Scoped', email: email('scoped'), position: 'QA', attendanceMode: 'ONLINE', resource: 'TRAINEE', onboardDate: '2026-12-01', departureDate: future, workspaceId: otherWorkspaceId, pmId: PM_ID }]).expect(201);
      expect(await prisma.user.findUniqueOrThrow({ where: { userId: id } })).toMatchObject({ workspaceId, pmId });
    });

    it('does not leak a user of another workspace, or touch it: the row is skipped, with the same reason as the ID of a PM', async () => {
      const res = await save([{ rowNumber: 2, userId: OTHER_WS, name: 'Test Overwrite' }, { rowNumber: 3, userId: PM_ID, name: 'Test Overwrite PM' }]).expect(201);
      expect(res.body).toEqual({ created: 0, updated: 0, skipped: 2, archived: 0, emailNotSent: [] });
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: OTHER_WS } })).name).toBe('Test Other Workspace');
      expect((await prisma.pm.findUniqueOrThrow({ where: { pmId: PM_ID } })).name).toBe('Test PM Two');
      const csv = Buffer.from(csvText([['Employee ID', 'Employee Name'], [OTHER_WS, 'Test Overwrite']]));
      const answer = await preview(csv, 'users.csv');
      expect(answer.rows[0]).toMatchObject({ action: 'skip', warnings: [{ field: 'userId', message: 'This ID is already used. This row is skipped.' }] });
      expect(JSON.stringify(answer)).not.toContain('Test Other Workspace');
    });
  });

  // The monthly upload (ADR-0018): one user type, a file that may have only Employee ID, name and email, defaults for what is empty,
  // and the users missing from the file kept or archived in the same all-or-nothing save. The tests of this block follow one story.
  describe('the monthly upload of one user type (Central R&D)', () => {
    const today = dhakaToday();
    const RND_HEAD = ['Employee ID', 'Employee Name', 'Email', 'Expertise', 'Bill Type', 'Non-Billed Date', 'SBU', 'Planned Status', 'Yrs of Experience', 'Note'];
    let A: string, B: string, C: string;
    const activeRnd = async () =>
      (await prisma.user.findMany({ where: { workspaceId, resource: 'CENTRAL_RND', archivedAt: null }, select: { userId: true } })).map((u) => u.userId).sort();
    const rndRow = (rowNumber: number, userId: string, tag: string, more: Record<string, unknown> = {}) => ({ rowNumber, userId, name: `Test Rnd ${tag}`, email: email(`rnd${tag.toLowerCase()}`), ...more });
    const rndFile = (rows: string[][]) => Buffer.from(csvText([RND_HEAD, ...rows]));
    const historyOf = (userId: string) => prisma.feedbackVersion.findMany({ where: { userId }, orderBy: { version: 'asc' } });
    const profile = async (userId: string) => (await call('get', `/directory/users/${userId}`, pm).expect(200)).body as { autoFilledFields: string[]; position: string; attendanceMode: string };

    beforeAll(async () => {
      [A, B, C] = await freeIds(3);
    });

    it('previews a file with only Employee ID, name, email and the Central R&D columns: no error, a default for every empty cell, and nothing saved', async () => {
      const before = await counts();
      const file = rndFile([
        [A, 'Test Rnd A', email('rnda'), 'Node.js', 'Billed', '', 'SBU 7', 'Continues', '3', 'First note'],
        [B, 'Test Rnd B', email('rndb'), 'SQL', 'Non-billed', ddmmyyyy(dayShift(today, -16)), '', 'Next project', '', ''],
        [C, 'Test Rnd C', email('rndc'), '', 'Billed', '', 'SBU 7', '', '', ''],
      ]);
      const answer = await previewType(file, 'central-rnd.csv', 'CENTRAL_RND');
      expect(answer.summary).toEqual({ total: 3, create: 3, update: 0, withErrors: 0, skip: 0, withWarnings: 0 });
      for (const row of answer.rows) {
        expect(row).toMatchObject({ action: 'create', errors: [], warnings: [], autoFilled: ['position', 'attendanceMode', 'onboardDate'] });
      }
      expect(await counts()).toEqual(before);
      expect(mails).toEqual([]);
    });

    it('a Central R&D upload lists the ACTIVE Central R&D users of this workspace who are not in the file: never a trainee, an archived user or another workspace', async () => {
      const answer = await previewType(rndFile([[A, 'Test Rnd A', email('rnda'), '', '', '', '', '', '', '']]), 'central-rnd.csv', 'CENTRAL_RND');
      const listed = answer.missing!.map((m) => m.userId);
      expect(listed).toEqual((await activeRnd()).filter((id) => id !== A)); // by Employee ID, and only these
      expect(listed).toContain(CENTRAL_EXISTING);
      expect(listed).toContain(NEW_CENTRAL);
      for (const never of [traineeId, EXISTING, NEW_ONE, ARCHIVED, OTHER_WS]) expect(listed).not.toContain(never);
      expect(answer.missing!.find((m) => m.userId === CENTRAL_EXISTING)).toEqual({ userId: CENTRAL_EXISTING, name: 'Test Central Existing', email: `${CENTRAL_EXISTING.toLowerCase()}.${run}@example.test`, billType: null, sbu: null, nonBilledSince: null });
    });

    it('a trainee upload is the other way round: its missing list has trainees only, never a Central R&D user', async () => {
      const answer = await previewType(Buffer.from(csvText([['Employee ID', 'Employee Name'], [EXISTING, 'Test Existing']])), 'trainees.csv', 'TRAINEE');
      const listed = answer.missing!.map((m) => m.userId);
      expect(listed).toContain(traineeId);
      expect(listed).not.toContain(EXISTING);
      for (const never of [CENTRAL_EXISTING, NEW_CENTRAL, ARCHIVED, OTHER_WS]) expect(listed).not.toContain(never);
      expect(listed.every((id) => !id.startsWith('BS-') || id === traineeId)).toBe(true);
    });

    it('saves the first month: the users are created with the defaults, marked incomplete, and get their email', async () => {
      const res = await save(
        [
          rndRow(2, A, 'A', { expertise: 'Node.js', billType: 'Billed', sbu: 'SBU 7', plannedStatus: 'Continues', experience: '3', notes: 'First note' }),
          rndRow(3, B, 'B', { expertise: 'SQL', billType: 'Non-billed', nonBilledSince: dayShift(today, -16), plannedStatus: 'Next project' }),
          rndRow(4, C, 'C', { billType: 'Billed', sbu: 'SBU 7' }),
        ],
        pm,
        { userType: 'CENTRAL_RND' },
      ).expect(201);
      expect(res.body).toEqual({ created: 3, updated: 0, skipped: 0, archived: 0, emailNotSent: [] });
      expect(mails.map((m) => m.to).sort()).toEqual([email('rnda'), email('rndb'), email('rndc')]);

      const a = await prisma.user.findUniqueOrThrow({ where: { userId: A } });
      expect(a).toMatchObject({
        workspaceId, pmId, resource: 'CENTRAL_RND', position: 'OTHER', customPosition: DEFAULT_POSITION_NAME, attendanceMode: 'PHYSICAL',
        departureDate: null, mustChangePassword: true, archivedAt: null, expertise: 'Node.js', billType: 'Billed', sbu: 'SBU 7',
      });
      expect(a.onboardDate.toISOString().slice(0, 10)).toBe(today);
      expect(a.autoFilledFields).toEqual(['position', 'attendanceMode', 'onboardDate']);
      expect(await prisma.credential.count({ where: { userId: { in: [A, B, C] } } })).toBe(3);
      expect(await historyOf(A)).toEqual([]);
    });

    it('the list and the profile say which fields got a default; a user nobody uploaded has none', async () => {
      const list = (await call('get', '/directory/users?resource=CENTRAL_RND&pageSize=50', pm).expect(200)).body as { items: { userId: string; autoFilledFields: string[] }[] };
      expect(list.items.find((i) => i.userId === A)!.autoFilledFields).toEqual(['position', 'attendanceMode', 'onboardDate']);
      expect(list.items.find((i) => i.userId === CENTRAL_EXISTING)!.autoFilledFields).toEqual([]);
      expect((await profile(B)).autoFilledFields).toEqual(['position', 'attendanceMode', 'onboardDate']);
      expect((await profile(CENTRAL_EXISTING)).autoFilledFields).toEqual([]);
    });

    it('the second month: a file without one of them lists them as missing, and looking changes nothing', async () => {
      const file = rndFile([
        [A, '', '', '', '', '', '', 'January plan', '', ''],
        [B, '', '', '', '', '', '', '', '', ''],
      ]);
      const answer = await previewType(file, 'central-rnd-january.csv', 'CENTRAL_RND');
      expect(answer.summary).toMatchObject({ total: 2, create: 0, update: 2, withErrors: 0 });
      expect(answer.rows[0]!.current).toMatchObject({ userId: A, autoFilledFields: ['position', 'attendanceMode', 'onboardDate'] });
      const listed = answer.missing!.map((m) => m.userId);
      expect(listed).toContain(C);
      expect(listed).not.toContain(A);
      expect(listed).not.toContain(B);
      expect(answer.missing!.find((m) => m.userId === C)).toEqual({ userId: C, name: 'Test Rnd C', email: email('rndc'), billType: 'Billed', sbu: 'SBU 7', nonBilledSince: null });
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: C } })).archivedAt).toBeNull();
    });

    it('a save that does not ask keeps the missing users: they stay active, with no history', async () => {
      const res = await save([{ rowNumber: 2, userId: A, plannedStatus: 'January plan' }, { rowNumber: 3, userId: B }], pm, { userType: 'CENTRAL_RND' }).expect(201);
      expect(res.body).toEqual({ created: 0, updated: 2, skipped: 0, archived: 0, emailNotSent: [] });
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: C } })).archivedAt).toBeNull();
      expect(await historyOf(C)).toEqual([]);
      expect(await activeRnd()).toContain(C);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: A } })).plannedStatus).toBe('January plan');
    });

    it('refuses to archive a user of another type, a user in the file, an archived user, one that does not exist, and a request without a reason, a note or the user type: 400, nothing saved', async () => {
      const before = await counts();
      const archive = (userIds: string[], more: Record<string, unknown> = {}) => ({ archive: { userIds, reason: 'LEFT_COMPANY', note: 'Not in the file.', ...more }, userType: 'CENTRAL_RND' });
      const rows = [{ rowNumber: 2, userId: A, plannedStatus: 'Should not be saved' }];
      const cases: [string, Record<string, unknown>, string][] = [
        ['a trainee', archive([traineeId]), `${traineeId} is not an active Central RND user of this workspace, so it cannot be archived.`],
        ['a user in the file', archive([A]), `${A} is in the file, so it cannot be archived.`],
        ['an archived user', archive([ARCHIVED]), `${ARCHIVED} is not an active Central RND user of this workspace, so it cannot be archived.`],
        ['a user of another workspace', archive([OTHER_WS]), `${OTHER_WS} is not an active Central RND user of this workspace, so it cannot be archived.`],
        ['no note', archive([C], { note: '  ' }), 'Write a note: why is this user archived?'],
        ['no reason', archive([C], { reason: undefined }), 'Choose a reason.'],
        ['a reason that is not in the list', archive([C], { reason: 'BORED' }), 'Choose a reason.'],
        ['no user type', { archive: { userIds: [C], reason: 'LEFT_COMPANY', note: 'Not in the file.' } }, 'Choose the user type of the file before archiving users.'],
      ];
      for (const [name, body, message] of cases) {
        const res = await call('post', '/auth/accounts/imports', pm).send({ rows, ...body });
        expect([name, res.status, res.body.message]).toEqual([name, 400, message]);
        // An archive target the save refuses has a code of its own; the other refusals do not.
        expect([name, res.body.code]).toEqual([name, message.endsWith('cannot be archived.') ? 'IMPORT_ARCHIVE_TARGET' : undefined]);
      }
      expect(await counts()).toEqual(before);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: C } })).archivedAt).toBeNull();
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: A } })).plannedStatus).toBe('January plan');
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: traineeId } })).archivedAt).toBeNull();
    });

    it('rolls the archive back with everything else when the save fails in the middle: nobody is archived, no history is written', async () => {
      const res = await save(
        [{ rowNumber: 2, userId: A, plannedStatus: 'Breaks\u0000the update' }],
        pm,
        { userType: 'CENTRAL_RND', archive: { userIds: [C], reason: 'LEFT_COMPANY', note: 'Not in the file.' } },
      );
      expect(res.status).toBe(500);
      expect(res.body.message).toBe('The upload could not be saved. Nothing was saved.');
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: C } })).archivedAt).toBeNull();
      expect(await historyOf(C)).toEqual([]);
    });

    it('a row with a problem stops the archive too: 400 with the rows, nobody is archived', async () => {
      const res = await save(
        [rndRow(2, await freeId(), 'Bad', { email: 'broken' })],
        pm,
        { userType: 'CENTRAL_RND', archive: { userIds: [C], reason: 'LEFT_COMPANY', note: 'Not in the file.' } },
      ).expect(400);
      expect(res.body.rows).toHaveLength(1);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: C } })).archivedAt).toBeNull();
    });

    it('archives the users the PM chose, with the same writes as Archive user (the date and a history row), in the same save as the rows', async () => {
      const res = await save(
        [{ rowNumber: 2, userId: A, plannedStatus: 'February plan' }, { rowNumber: 3, userId: B }],
        pm,
        { userType: 'CENTRAL_RND', archive: { userIds: [C], reason: 'LEFT_COMPANY', note: ' Not in the February list. ' } },
      ).expect(201);
      expect(res.body).toEqual({ created: 0, updated: 2, skipped: 0, archived: 1, emailNotSent: [] });
      const c = await prisma.user.findUniqueOrThrow({ where: { userId: C } });
      expect(c.archivedAt).not.toBeNull();
      expect(await historyOf(C)).toMatchObject([{ workspaceId, userId: C, authorId: pmId, version: 1, text: '[System] Archived - Left the company. Not in the February list.' }]);
      // the user is gone from the list, the others stay, and the identity rows are not touched
      expect(await activeRnd()).not.toContain(C);
      expect(await activeRnd()).toEqual(expect.arrayContaining([A, B]));
      expect(await prisma.credential.count({ where: { userId: C } })).toBe(1);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: A } })).plannedStatus).toBe('February plan');
      // and an archived user is not in the next month's missing list
      const next = await previewType(rndFile([[A, '', '', '', '', '', '', '', '', '']]), 'central-rnd-march.csv', 'CENTRAL_RND');
      expect(next.missing!.map((m) => m.userId)).not.toContain(C);
    });

    it('archiving the same user again is a 400 (it is no longer an active user), and the history keeps one row', async () => {
      const res = await save([{ rowNumber: 2, userId: A }], pm, { userType: 'CENTRAL_RND', archive: { userIds: [C], reason: 'OTHER', note: 'Again.' } }).expect(400);
      expect(res.body.message).toBe(`${C} is not an active Central RND user of this workspace, so it cannot be archived.`);
      expect(await historyOf(C)).toHaveLength(1);
    });

    it('a row the PM skips is not checked and not saved, and the rest of the file is', async () => {
      const [D, E, F] = await freeIds(3);
      const res = await save(
        [
          rndRow(2, D, 'D', { decision: 'skip' }),
          rndRow(3, E, 'E', { email: 'broken', decision: 'skip' }), // would block the save if it were added
          rndRow(4, F, 'F', { decision: 'add' }),
        ],
        pm,
        { userType: 'CENTRAL_RND' },
      ).expect(201);
      expect(res.body).toEqual({ created: 1, updated: 0, skipped: 2, archived: 0, emailNotSent: [] });
      expect(await prisma.user.findUnique({ where: { userId: D } })).toBeNull();
      expect(await prisma.user.findUnique({ where: { userId: E } })).toBeNull();
      expect(await prisma.user.findUnique({ where: { userId: F } })).not.toBeNull();
      expect(mails.map((m) => m.to)).toEqual([email('rndf')]);
    });

    it('without a user type an empty cell is a trainee with defaults, who still needs a departure date', async () => {
      const [G, H] = await freeIds(2);
      const blocked = await save([{ rowNumber: 2, userId: G, name: 'Test Plain G', email: email('plainG') }]).expect(400);
      expect(blocked.body.rows).toEqual([{ rowNumber: 2, errors: [{ field: 'departureDate', message: expect.stringContaining('Departure date') }] }]);
      const res = await save([{ rowNumber: 2, userId: H, name: 'Test Plain H', email: email('plainH'), departureDate: dayShift(today, 90) }]).expect(201);
      expect(res.body).toMatchObject({ created: 1 });
      expect(await prisma.user.findUniqueOrThrow({ where: { userId: H } })).toMatchObject({ resource: 'TRAINEE', position: 'OTHER', customPosition: DEFAULT_POSITION_NAME, attendanceMode: 'PHYSICAL', autoFilledFields: ['position', 'attendanceMode', 'onboardDate'] });
      expect(await prisma.user.findUnique({ where: { userId: G } })).toBeNull();
    });

    it('a later upload that fills a defaulted field takes it off the list; an empty cell never clears it, and the other fields stay marked', async () => {
      // B was created with all three defaults; this month's file tells the attendance mode (and nothing else)
      await save([{ rowNumber: 2, userId: B, attendanceMode: 'ONLINE' }], pm, { userType: 'CENTRAL_RND' }).expect(201);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: B } })).attendanceMode).toBe('ONLINE');
      expect((await profile(B)).autoFilledFields).toEqual(['position', 'onboardDate']);
      // an empty cell changes nothing: the user is still marked
      await save([{ rowNumber: 2, userId: B, attendanceMode: '', onboardDate: null }], pm, { userType: 'CENTRAL_RND' }).expect(201);
      expect((await profile(B)).autoFilledFields).toEqual(['position', 'onboardDate']);
    });

    it('Edit user empties the list (the PM has now checked the user), and the screens show it', async () => {
      expect((await profile(A)).autoFilledFields).toEqual(['position', 'attendanceMode', 'onboardDate']);
      await call('put', `/directory/users/${A}`, pm)
        .send({ name: 'Test Rnd A', email: email('rnda'), position: 'BACKEND', resource: 'CENTRAL_RND', attendanceMode: 'ONLINE', onboardDate: '2026-12-01', departureDate: null, teamIds: [alphaId] })
        .expect(200);
      const edited = await prisma.user.findUniqueOrThrow({ where: { userId: A } });
      expect(edited).toMatchObject({ position: 'BACKEND', customPosition: null, attendanceMode: 'ONLINE', autoFilledFields: [] });
      expect((await profile(A)).autoFilledFields).toEqual([]);
      const list = (await call('get', '/directory/users?resource=CENTRAL_RND&pageSize=50', pm).expect(200)).body as { items: { userId: string; autoFilledFields: string[] }[] };
      expect(list.items.find((i) => i.userId === A)!.autoFilledFields).toEqual([]);
      expect(list.items.find((i) => i.userId === B)!.autoFilledFields).toEqual(['position', 'onboardDate']); // not edited: still marked
    });

    it('the request and the answer of the screen on develop (PR #76) still work: rows only in, the three old fields out', async () => {
      const id = await freeId();
      const csv = Buffer.from(csvText([['Employee ID', 'Employee Name', 'Email', 'Position', 'Attendance Mode', 'User Type', 'Onboarding Date', 'Departure Date'], [id, 'Test Old Screen', email('old'), 'Backend', 'Online', 'Trainee', '2026-12-01', dayShift(today, 200)]]));
      const answer = await preview(csv, 'old.csv');
      expect(Object.keys(answer).sort()).toEqual(['columns', 'rows', 'summary']); // no user type: no missing list
      const res = await call('post', '/auth/accounts/imports', pm).send({ rows: [{ rowNumber: 2, userId: id, name: 'Test Old Screen', email: email('old'), position: 'BACKEND', attendanceMode: 'ONLINE', resource: 'TRAINEE', onboardDate: '2026-12-01', departureDate: dayShift(today, 200) }] }).expect(201);
      expect(res.body).toMatchObject({ created: 1, updated: 0, emailNotSent: [] });
      expect(res.body).toEqual({ created: 1, updated: 0, skipped: 0, archived: 0, emailNotSent: [] }); // only gained fields
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: id } })).autoFilledFields).toEqual([]);
    });
  });

  // The save route reads a JSON body of up to 5 MB (a file of 5 MB can carry thousands of rows). Every other route keeps the small default
  // (100 KB), so the bigger limit must not leak to them.
  describe('the size of a JSON body', () => {
    const OVER_100_KB = 100 * 1024;

    it('a save whose body is over 100 KB is accepted and creates the users', async () => {
      const count = 400;
      const ids = await freeIds(count);
      const rows = ids.map((userId, i) => ({
        rowNumber: i + 2,
        userId,
        name: `Test Bulk User ${i + 1}`,
        email: email(`bulk${i + 1}`),
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        resource: 'TRAINEE',
        onboardDate: '2026-12-01',
        departureDate: dayShift(dhakaToday(), 200),
        notes: `Made-up note for the made-up user number ${i + 1}, only here to make the body bigger.`,
      }));
      expect(Buffer.byteLength(JSON.stringify({ rows }))).toBeGreaterThan(OVER_100_KB);
      const before = await counts();

      const res = await save(rows).expect(201);

      expect(res.body).toEqual({ created: count, updated: 0, skipped: 0, archived: 0, emailNotSent: [] });
      const after = await counts();
      expect(after.users - before.users).toBe(count);
      expect(after.credentials - before.credentials).toBe(count);
      expect(await prisma.user.count({ where: { workspaceId, userId: { in: ids } } })).toBe(count);
      expect(mails.filter((m) => m.to.startsWith('test.bulk')).length).toBe(count);
    }, 120_000);

    it('a body over 100 KB is still refused (413) on every other JSON route, with or without sign-in', async () => {
      const big = 'a'.repeat(150 * 1024);
      expect(Buffer.byteLength(JSON.stringify({ password: big }))).toBeGreaterThan(OVER_100_KB);
      const before = await counts();

      await call('post', '/auth/login').send({ identifier: pmEmail, password: big }).expect(413);
      await call('post', '/auth/accounts/trainees', pm).send({ name: big }).expect(413);
      // the same path with something added to it is not the upload route either
      await call('post', '/auth/accounts/imports/preview', pm).send({ rows: [{ rowNumber: 2, userId: big }] }).expect(413);
      // and on the upload route itself the limit is its own: 5 MB
      // (a new user with no name, email or departure date is not complete, so this is a 400 of the checker, not of the body limit)
      await save([{ rowNumber: 2, userId: await freeId(), notes: 'a'.repeat(150 * 1024) }]).expect(400);

      expect(await counts()).toEqual(before);
    });
  });
});
