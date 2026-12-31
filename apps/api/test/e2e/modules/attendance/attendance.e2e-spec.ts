import { type CanActivate, type ExecutionContext, type INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { AttendanceController } from '../../../../src/modules/attendance/attendance.controller.js';
import { AttendanceService } from '../../../../src/modules/attendance/attendance.service.js';
import { ERP_CLIENT } from '../../../../src/modules/attendance/erp/erp.client.js';
import { createFakePrisma } from '../../../support/modules/attendance/sync/fake-prisma.js';
import { configureApp } from '../../../../src/config/configure-app.js';

// Real controller, service, RolesGuard and calculation. Fake: the database and the login guard.
// The test guard sets req.user from the x-test-user header (the real guard sets it from the JWT).
const ACTORS: Record<string, { sub: string; workspaceId: string; role: 'PM' | 'USER' }> = {
  PM001: { sub: 'PM001', workspaceId: 'w1', role: 'PM' },
  PM002: { sub: 'PM002', workspaceId: 'w1', role: 'PM' },
  PMX: { sub: 'PMX', workspaceId: 'w2', role: 'PM' },
  BS1: { sub: 'BS1', workspaceId: 'w1', role: 'USER' },
  BS2: { sub: 'BS2', workspaceId: 'w1', role: 'USER' },
  BS3: { sub: 'BS3', workspaceId: 'w1', role: 'USER' },
  BS4: { sub: 'BS4', workspaceId: 'w1', role: 'USER' },
  BSX: { sub: 'BSX', workspaceId: 'w2', role: 'USER' },
};
const testGuard: CanActivate = {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    const actor = ACTORS[String(req.headers['x-test-user'])];
    if (!actor) throw new UnauthorizedException();
    req.user = actor;
    return true;
  },
};

const t = (hhmmss: string) => new Date(`1970-01-01T${hhmmss}Z`);
const d = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const NOW = new Date('2026-11-24T04:00:00Z'); // Tuesday 10:00 in Dhaka
const Q = 'from=2026-11-16&to=2026-11-24';

let app: INestApplication;
let fake: ReturnType<typeof createFakePrisma>;

function seed(): void {
  const user = (userId: string, workspaceId: string, pmId: string, attendanceMode: 'PHYSICAL' | 'ONLINE' = 'PHYSICAL') =>
    fake.db.users.push({ userId, name: `Name of ${userId}`, workspaceId, pmId, attendanceMode, onboardDate: d('2026-11-01'), departureDate: null });
  user('BS1', 'w1', 'PM001');
  user('BS2', 'w1', 'PM001');
  user('BS3', 'w1', 'PM002');
  user('BS4', 'w1', 'PM001', 'ONLINE'); // online user: a working day without a record is WFH
  user('BSX', 'w2', 'PMX');
  for (const [userId, workspaceId] of [['BS1', 'w1'], ['BS2', 'w1'], ['BS4', 'w1'], ['BSX', 'w2']] as const) {
    fake.db.mappings.push({ id: `m-${userId}`, workspaceId, userId, kind: 'ERP', externalId: `E-${userId}` });
  }
  const row = (userId: string, workspaceId: string, date: string, entry: string | null, exit: string | null, hours: number | null, late: number) =>
    fake.db.attendance.push({
      id: `${userId}-${date}`, workspaceId, userId, date: d(date),
      entryTime: entry ? t(entry) : null, exitTime: exit ? t(exit) : null,
      hours, lateMinutes: late, isOfficeTrip: false, source: 'ERP', enteredById: null, syncedAt: NOW,
    });
  row('BS1', 'w1', '2026-11-16', '09:00:00', '18:00:00', 8.0, 0);
  row('BS1', 'w1', '2026-11-17', '09:45:00', null, null, 15); // late and missing exit
  row('BS2', 'w1', '2026-11-16', '10:00:00', '18:30:00', 8.5, 30);
  row('BSX', 'w2', '2026-11-16', '07:00:00', '15:00:00', 8.0, 0);
  row('BS4', 'w1', '2026-11-17', '09:00:00', '18:00:00', 9.0, 0); // an online user with a record is Present
  fake.db.leave.push({ id: 'l4', workspaceId: 'w1', userId: 'BS4', startDate: d('2026-11-19'), endDate: d('2026-11-19'), status: 'APPROVED' });
  fake.db.holidays.push({ id: 'h1', workspaceId: 'w1', date: d('2026-11-18'), name: 'Sample holiday: Founders Day' });
  fake.db.syncRuns.push({
    id: 'r1', workspaceId: 'w1', integrationKey: 'ERP', status: 'SUCCEEDED',
    startedAt: new Date('2026-11-24T01:59:00Z'), finishedAt: new Date('2026-11-24T02:00:00Z'),
  });
  fake.db.syncRuns.push({
    id: 'r2', workspaceId: 'w2', integrationKey: 'ERP', status: 'SUCCEEDED',
    startedAt: new Date('2026-11-24T01:59:00Z'), finishedAt: new Date('2026-11-24T02:00:00Z'),
  });
}

beforeAll(async () => {
  fake = createFakePrisma();
  seed();
  const moduleRef = await Test.createTestingModule({
    controllers: [AttendanceController],
    providers: [
      AttendanceService,
      { provide: PrismaService, useValue: fake.prisma },
      { provide: ERP_CLIENT, useValue: { mode: 'SAMPLE' } },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(testGuard)
    .compile();
  moduleRef.get(AttendanceService).now = () => NOW;
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

const as = (who: string, path: string) => request(app.getHttpServer()).get(path).set('x-test-user', who);
const presentOn = (body: { days: { date: string; entryTime?: string | null }[] }, date: string) =>
  body.days.find((x) => x.date === date)?.entryTime;

describe('GET /attendance/erp: access', () => {
  it('401 without a logged-in user', async () => {
    await request(app.getHttpServer()).get(`/attendance/erp?${Q}`).expect(401);
  });

  it('a trainee reads own data', async () => {
    const res = await as('BS1', `/attendance/erp?${Q}`).expect(200);
    expect(presentOn(res.body, '2026-11-16')).toBe('09:00:00');
  });

  it('trainee A never sees trainee B, also when A sends the ID of B', async () => {
    const res = await as('BS1', `/attendance/erp?traineeId=BS2&${Q}`).expect(200);
    expect(presentOn(res.body, '2026-11-16')).toBe('09:00:00'); // A's own row, not B's 10:00:00
    expect(JSON.stringify(res.body)).not.toContain('10:00:00');
    const b = await as('BS2', `/attendance/erp?${Q}`).expect(200);
    expect(presentOn(b.body, '2026-11-16')).toBe('10:00:00');
  });

  it('a PM sees an authorized trainee', async () => {
    const res = await as('PM001', `/attendance/erp?traineeId=BS2&${Q}`).expect(200);
    expect(presentOn(res.body, '2026-11-16')).toBe('10:00:00');
  });

  it('every PM can read a user of another PM (every PM sees every user)', async () => {
    const other = await as('PM002', `/attendance/erp?traineeId=BS1&${Q}`).expect(200);
    expect(presentOn(other.body, '2026-11-16')).toBe('09:00:00');
    await as('PM001', `/attendance/erp?traineeId=BS3&${Q}`).expect(200);
  });

  it('a PM without traineeId gets 400', async () => {
    await as('PM001', `/attendance/erp?${Q}`).expect(400);
  });

  it('a PM cannot read a user of another workspace (403)', async () => {
    await as('PM001', `/attendance/erp?traineeId=BSX&${Q}`).expect(403);
    await as('PMX', `/attendance/erp?traineeId=BS1&${Q}`).expect(403);
  });

  it('a user of another workspace sees only own workspace data', async () => {
    const res = await as('BSX', `/attendance/erp?${Q}`).expect(200);
    expect(presentOn(res.body, '2026-11-16')).toBe('07:00:00');
    expect(res.body.days.some((x: { holidayName?: string }) => x.holidayName)).toBe(false); // w1 holiday not visible
  });
});

describe('GET /attendance/erp: content', () => {
  it('returns the stored lateMinutes per day (null without a record); late days still count as Present', async () => {
    const res = await as('BS1', `/attendance/erp?${Q}`).expect(200);
    const day = (date: string) => res.body.days.find((x: { date: string }) => x.date === date);
    expect(day('2026-11-16')).toMatchObject({ status: 'PRESENT', lateMinutes: 0 });
    expect(day('2026-11-17')).toMatchObject({ status: 'PRESENT', lateMinutes: 15 }); // late and missing exit
    expect(day('2026-11-19')).toMatchObject({ status: 'ABSENT', lateMinutes: null });
    expect(day('2026-11-21')).toMatchObject({ status: 'WEEKEND', lateMinutes: null });
    const pm = await as('PM001', `/attendance/erp?traineeId=BS2&${Q}`).expect(200);
    expect(pm.body.days.find((x: { date: string }) => x.date === '2026-11-16')).toMatchObject({ status: 'PRESENT', lateMinutes: 30 });
  });

  it('names the trainee the days belong to (trainee and PM view)', async () => {
    const own = await as('BS1', `/attendance/erp?${Q}`).expect(200);
    expect(own.body.trainee).toEqual({ userId: 'BS1', name: 'Name of BS1' });
    const pm = await as('PM001', `/attendance/erp?traineeId=BS2&${Q}`).expect(200);
    expect(pm.body.trainee).toEqual({ userId: 'BS2', name: 'Name of BS2' });
  });

  it('an online user: no record is WFH, a record is Present, approved leave is Leave, weekend and holiday stay off', async () => {
    const res = await as('BS4', `/attendance/erp?${Q}`).expect(200);
    const status = (date: string) => res.body.days.find((x: { date: string }) => x.date === date)?.status;
    expect(status('2026-11-16')).toBe('WFH');
    expect(status('2026-11-17')).toBe('PRESENT');
    expect(status('2026-11-18')).toBe('HOLIDAY');
    expect(status('2026-11-19')).toBe('LEAVE');
    expect(status('2026-11-20')).toBe('WEEKEND'); // Friday
    expect(status('2026-11-21')).toBe('WEEKEND'); // Saturday
    expect(status('2026-11-22')).toBe('WFH'); // Sunday is a working day
    expect(status('2026-11-23')).toBe('WFH');
    expect(status('2026-11-24')).toBe('WFH'); // today
    // 16, 20, 23, 24 are WFH; 17 present; 19 leave
    expect(res.body.summary).toMatchObject({ wfh: 4, present: 1, leave: 1, absent: 0, workingDays: 6 });
  });

  it('an office user keeps ABSENT and has wfh 0 (never null)', async () => {
    const res = await as('BS1', `/attendance/erp?${Q}`).expect(200);
    expect(res.body.summary.wfh).toBe(0);
  });

  it('shows the sample source mode and the sync state', async () => {
    const res = await as('BS1', `/attendance/erp?${Q}`).expect(200);
    expect(res.body.sourceMode).toBe('SAMPLE');
    expect(res.body.sync).toEqual({ lastRunStatus: 'SUCCEEDED', lastSucceededAt: '2026-11-24T02:00:00.000Z' });
  });

  it('days and summary agree and the invariant holds', async () => {
    const res = await as('BS1', `/attendance/erp?${Q}`).expect(200);
    const { days, summary: s } = res.body;
    expect(s.totalDays).toBe(days.length);
    expect(s.workingDays).toBe(days.filter((x: { kind: string }) => x.kind === 'WORKING').length);
    expect(s.present + s.wfh + s.manual + s.leave + s.absent + s.officeTrip + s.entryUnknown + s.notSynced + s.inProgress).toBe(s.workingDays);
    expect(s.wfh).toBe(0);
    // 16 present, 17 present (missing exit), 18 holiday, 19 absent, 20/21 weekend (Fri/Sat), 22 absent, 23 absent, 24 in progress
    expect(s).toMatchObject({ totalDays: 9, weekendAndHolidayDays: 3, workingDays: 6, present: 2, absent: 3, inProgress: 1 });
  });

  it('Friday and Saturday are WEEKEND, Sunday is a working day, the holiday is HOLIDAY, today is IN_PROGRESS', async () => {
    const res = await as('BS1', `/attendance/erp?${Q}`).expect(200);
    const status = (date: string) => res.body.days.find((x: { date: string }) => x.date === date)?.status;
    expect(status('2026-11-20')).toBe('WEEKEND'); // Friday
    expect(status('2026-11-21')).toBe('WEEKEND'); // Saturday
    expect(status('2026-11-22')).toBe('ABSENT'); // Sunday is a working day
    expect(status('2026-11-18')).toBe('HOLIDAY');
    expect(status('2026-11-24')).toBe('IN_PROGRESS');
  });

  it('missing exit: Present, workHours null, CHECKOUT_UNKNOWN', async () => {
    const res = await as('BS1', `/attendance/erp?${Q}`).expect(200);
    expect(res.body.days.find((x: { date: string }) => x.date === '2026-11-17')).toMatchObject({
      status: 'PRESENT', exitTime: null, workHours: null, workStatus: 'CHECKOUT_UNKNOWN',
    });
  });

  it('a trainee with no ERP mapping gets NOT_SYNCED, never ABSENT', async () => {
    const res = await as('PM002', `/attendance/erp?traineeId=BS3&${Q}`).expect(200);
    expect(res.body.summary.absent).toBe(0);
    expect(res.body.summary.notSynced).toBe(5);
  });

  it('a failed latest sync shows in sync, and days outside coverage are NOT_SYNCED, not ABSENT', async () => {
    fake.db.syncRuns.length = 0;
    fake.db.syncRuns.push(
      { id: 'a', workspaceId: 'w1', integrationKey: 'ERP', status: 'SUCCEEDED', startedAt: new Date('2026-11-10T01:59:00Z'), finishedAt: new Date('2026-11-10T02:00:00Z') },
      { id: 'b', workspaceId: 'w1', integrationKey: 'ERP', status: 'FAILED', startedAt: new Date('2026-11-24T01:59:00Z'), finishedAt: new Date('2026-11-24T02:00:00Z') },
    );
    const res = await as('BS1', `/attendance/erp?from=2026-11-09&to=2026-11-24`).expect(200);
    expect(res.body.sync).toEqual({ lastRunStatus: 'FAILED', lastSucceededAt: '2026-11-10T02:00:00.000Z' });
    const status = (date: string) => res.body.days.find((x: { date: string }) => x.date === date).status;
    expect(status('2026-11-09')).toBe('ABSENT'); // inside coverage (up to 9 Nov)
    expect(status('2026-11-12')).toBe('NOT_SYNCED');
    expect(status('2026-11-19')).toBe('NOT_SYNCED');
  });

  it('no successful run at all: every working day without a row is NOT_SYNCED', async () => {
    fake.db.syncRuns.length = 0;
    const res = await as('BS1', `/attendance/erp?${Q}`).expect(200);
    expect(res.body.summary.absent).toBe(0);
    expect(res.body.sync).toEqual({ lastRunStatus: null, lastSucceededAt: null });
  });

  it('only approved leave protects a day', async () => {
    fake.db.leave.push(
      { id: 'l1', workspaceId: 'w1', userId: 'BS1', startDate: d('2026-11-19'), endDate: d('2026-11-19'), status: 'APPROVED' },
      { id: 'l2', workspaceId: 'w1', userId: 'BS1', startDate: d('2026-11-22'), endDate: d('2026-11-22'), status: 'PENDING' },
      { id: 'l3', workspaceId: 'w1', userId: 'BS2', startDate: d('2026-11-23'), endDate: d('2026-11-23'), status: 'APPROVED' }, // other user
    );
    fake.db.syncRuns.push({ id: 'c', workspaceId: 'w1', integrationKey: 'ERP', status: 'SUCCEEDED', startedAt: NOW, finishedAt: new Date('2026-11-24T02:00:00Z') });
    const res = await as('BS1', `/attendance/erp?${Q}`).expect(200);
    const status = (date: string) => res.body.days.find((x: { date: string }) => x.date === date).status;
    expect(status('2026-11-19')).toBe('LEAVE');
    expect(status('2026-11-22')).toBe('ABSENT'); // pending leave does not protect
    expect(status('2026-11-23')).toBe('ABSENT');
  });
});

describe('GET /attendance/erp: input checks', () => {
  it('a range over 62 days gives 400; exactly 62 is fine', async () => {
    await as('BS1', '/attendance/erp?from=2026-09-01&to=2026-11-24').expect(400);
    await as('BS1', '/attendance/erp?from=2026-09-23&to=2026-11-23').expect(200); // 62 days
    await as('BS1', '/attendance/erp?from=2026-09-22&to=2026-11-23').expect(400); // 63 days
  });

  it.each([
    ['missing from', 'to=2026-11-24'],
    ['missing to', 'from=2026-11-01'],
    ['not a date', 'from=abc&to=2026-11-24'],
    ['impossible date', 'from=2026-13-45&to=2026-11-24'],
    ['wrong format', 'from=2026-1-5&to=2026-11-24'],
    ['from after to', 'from=2026-11-24&to=2026-11-01'],
  ])('bad date gives 400 (%s)', async (_name, q) => {
    await as('BS1', `/attendance/erp?${q}`).expect(400);
  });
});

describe('no write routes', () => {
  it.each(['post', 'put', 'patch', 'delete'] as const)('%s /attendance/erp does not exist', async (method) => {
    const res = await request(app.getHttpServer())[method]('/attendance/erp').set('x-test-user', 'PM001').send({});
    expect(res.status).toBe(404);
  });
});
