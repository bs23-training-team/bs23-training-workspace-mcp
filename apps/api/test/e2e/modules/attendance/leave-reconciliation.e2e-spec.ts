import { type CanActivate, type ExecutionContext, type INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { GrowthTriggersService } from '../../../../src/modules/growth-core/index.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { NotificationsService } from '../../../../src/modules/notifications/notifications.service.js';
import { AttendanceController } from '../../../../src/modules/attendance/attendance.controller.js';
import { AttendanceService } from '../../../../src/modules/attendance/attendance.service.js';
import { ERP_CLIENT } from '../../../../src/modules/attendance/erp/erp.client.js';
import { LeaveController } from '../../../../src/modules/attendance/leave/leave.controller.js';
import { LeaveService } from '../../../../src/modules/attendance/leave/leave.service.js';
import { ReconciliationController } from '../../../../src/modules/attendance/reconciliation/reconciliation.controller.js';
import { ReconciliationService } from '../../../../src/modules/attendance/reconciliation/reconciliation.service.js';
import { createFakePrisma } from '../../../support/modules/attendance/sync/fake-prisma.js';
import { configureApp } from '../../../../src/config/configure-app.js';

// Real controllers, services, RolesGuard and calculation. Fake: the database and the login guard.
const ACTORS: Record<string, { sub: string; workspaceId: string; role: 'PM' | 'USER' }> = {
  PM001: { sub: 'PM001', workspaceId: 'w1', role: 'PM' },
  PM002: { sub: 'PM002', workspaceId: 'w1', role: 'PM' },
  PMX: { sub: 'PMX', workspaceId: 'w2', role: 'PM' },
  BS1: { sub: 'BS1', workspaceId: 'w1', role: 'USER' },
  BS2: { sub: 'BS2', workspaceId: 'w1', role: 'USER' },
  BS3: { sub: 'BS3', workspaceId: 'w1', role: 'USER' },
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

const d = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const NOW = new Date('2026-11-24T04:00:00Z'); // Tuesday 10:00 in Dhaka, today = 2026-11-24

let app: INestApplication;
let fake: ReturnType<typeof createFakePrisma>;
// growth-core is faked: the real one reads the database. Its own tests cover afterStreakChange.
const growth = { afterStreakChange: vi.fn(async (_workspaceId: string, _userId: string): Promise<void> => undefined) };
// The notices are faked too (the fake database has no Notification table). leave.service.spec.ts checks what is sent and
// test/leave-notices.e2e-spec.ts checks it on a real database.
const notices = { notifyAllPms: vi.fn(async (): Promise<number> => 0), notifyUser: vi.fn(async (): Promise<void> => undefined) };

const http = () => request(app.getHttpServer());
const post = (who: string, path: string, body: unknown) => http().post(path).set('x-test-user', who).send(body as object);
const patch = (who: string, path: string, body: unknown = {}) => http().patch(path).set('x-test-user', who).send(body as object);
const get = (who: string, path: string) => http().get(path).set('x-test-user', who);

beforeAll(async () => {
  fake = createFakePrisma();
  const user = (userId: string, name: string, workspaceId: string, pmId: string) =>
    fake.db.users.push({ userId, name, workspaceId, pmId, onboardDate: d('2026-11-01'), departureDate: null });
  user('BS1', 'Trainee One', 'w1', 'PM001');
  user('BS2', 'Trainee Two', 'w1', 'PM001');
  user('BS3', 'Trainee Three', 'w1', 'PM002');
  user('BSX', 'Trainee Other Workspace', 'w2', 'PMX');
  fake.db.pms.push({ pmId: 'PM001', workspaceId: 'w1', name: 'Manager One' }, { pmId: 'PM002', workspaceId: 'w1', name: 'Manager Two' });
  fake.db.mappings.push({ id: 'm1', workspaceId: 'w1', userId: 'BS1', kind: 'ERP', externalId: 'E1' });
  fake.db.syncRuns.push({
    id: 'r1', workspaceId: 'w1', integrationKey: 'ERP', status: 'SUCCEEDED',
    startedAt: new Date('2026-11-24T01:59:00Z'), finishedAt: new Date('2026-11-24T02:00:00Z'),
  });

  const moduleRef = await Test.createTestingModule({
    controllers: [AttendanceController, LeaveController, ReconciliationController],
    providers: [
      AttendanceService,
      LeaveService,
      ReconciliationService,
      { provide: PrismaService, useValue: fake.prisma },
      { provide: ERP_CLIENT, useValue: { mode: 'SAMPLE' } },
      { provide: GrowthTriggersService, useValue: growth },
      { provide: NotificationsService, useValue: notices },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(testGuard)
    .compile();
  moduleRef.get(AttendanceService).now = () => NOW;
  moduleRef.get(ReconciliationService).now = () => NOW;
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

const LEAVE = { start: '2026-11-25', end: '2026-11-26', type: 'Personal', reason: '  Family event  ' };

describe('leave: access', () => {
  it('401 without a logged-in user', async () => {
    await http().get('/leave/mine').expect(401);
    await http().post('/leave').send(LEAVE).expect(401);
    await http().get('/reconciliation/mine').expect(401);
  });

  it('403 when the role does not match the route', async () => {
    await post('PM001', '/leave', LEAVE).expect(403);
    await get('PM001', '/leave/mine').expect(403);
    await get('BS1', '/leave').expect(403);
    await patch('BS1', '/leave/x/decision', { approve: true, note: 'ok' }).expect(403);
    await post('PM001', '/reconciliation', { dates: ['2026-11-20'], reason: 'x' }).expect(403);
    await get('PM001', '/reconciliation/mine').expect(403);
    await get('BS1', '/reconciliation').expect(403);
    await patch('BS1', '/reconciliation/x/resolve').expect(403);
  });
});

describe('leave: request, list, decide', () => {
  let leaveId: string;

  it('a trainee creates a request (201, trimmed reason, no e-mail, own user only)', async () => {
    const res = await post('BS1', '/leave', { ...LEAVE, traineeUserId: 'BS3' }).expect(201);
    leaveId = res.body.id;
    expect(res.body).toMatchObject({
      traineeUserId: 'BS1',
      traineeName: 'Trainee One',
      start: '2026-11-25',
      end: '2026-11-26',
      days: 2,
      type: 'Personal',
      reason: 'Family event',
      status: 'PENDING',
      review: null,
      reviewerId: null,
      reviewerName: null,
      reviewedAt: null,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/email|@/);
  });

  it('400 on bad input', async () => {
    const bad = (patchBody: object) => post('BS2', '/leave', { ...LEAVE, ...patchBody }).expect(400);
    await bad({ start: '2026-13-45' });
    await bad({ end: 'nope' });
    await bad({ start: '2026-11-27', end: '2026-11-26' });
    await bad({ type: 'SICK' });
    await bad({ type: 'PERSONAL' }); // the wire value is the label 'Personal'
    await bad({ type: 'toString' }); // not an own key of the label map
    await bad({ reason: '   ' });
    await bad({ reason: 'x'.repeat(1001) });
    await post('BS2', '/leave', undefined).expect(400);
    await post('BS2', '/leave', { ...LEAVE, start: '2026-10-25', end: '2026-10-25' }).expect(201);
  });

  it('409 when the dates overlap an own pending request', async () => {
    await post('BS1', '/leave', { ...LEAVE, start: '2026-11-26', end: '2026-11-28' }).expect(409);
    // another trainee may use the same dates
    await post('BS2', '/leave', LEAVE).expect(201);
  });

  it('the trainee sees only own requests, newest first', async () => {
    const res = await get('BS2', '/leave/mine').expect(200);
    expect(res.body.items.map((i: { start: string }) => i.start)).toEqual(['2026-11-25', '2026-10-25']);
    expect(res.body.items.every((i: { traineeUserId: string }) => i.traineeUserId === 'BS2')).toBe(true);
    const one = await get('BS1', '/leave/mine').expect(200);
    expect(one.body.items).toHaveLength(1);
  });

  it('every PM of the workspace sees every user of it, a PM of another workspace sees none, and the status filter works', async () => {
    await post('BS3', '/leave', LEAVE).expect(201); // created by PM002; PM001 sees it too
    const res = await get('PM001', '/leave').expect(200);
    expect(res.body.items.map((i: { traineeUserId: string }) => i.traineeUserId).sort()).toEqual(['BS1', 'BS2', 'BS2', 'BS3']);
    const other = await get('PM002', '/leave').expect(200);
    expect(other.body.items.map((i: { traineeUserId: string }) => i.traineeUserId).sort()).toEqual(['BS1', 'BS2', 'BS2', 'BS3']);
    expect((await get('PMX', '/leave').expect(200)).body.items).toEqual([]);
    expect((await get('PM001', '/leave?status=APPROVED').expect(200)).body.items).toEqual([]);
    expect((await get('PM001', '/leave?status=PENDING').expect(200)).body.items).toHaveLength(4);
    await get('PM001', '/leave?status=WHATEVER').expect(400);
  });

  it('decision: 400 without a note or with a bad approve flag', async () => {
    await patch('PM001', `/leave/${leaveId}/decision`, { approve: true }).expect(400);
    await patch('PM001', `/leave/${leaveId}/decision`, { approve: true, note: '  ' }).expect(400);
    await patch('PM001', `/leave/${leaveId}/decision`, { approve: true, note: 'x'.repeat(501) }).expect(400);
    await patch('PM001', `/leave/${leaveId}/decision`, { approve: 'yes', note: 'x' }).expect(400);
    await patch('PM001', `/leave/${leaveId}/decision`, { outcome: 'APPROVED', note: 'x' }).expect(400); // old field name
  });

  it('decision: a PM of another workspace gets 404, unknown id gets 404, and nothing changes', async () => {
    await patch('PMX', `/leave/${leaveId}/decision`, { approve: true, note: 'ok' }).expect(404);
    await patch('PM001', '/leave/does-not-exist/decision', { approve: true, note: 'ok' }).expect(404);
    expect(fake.db.leaveDecisions).toHaveLength(0);
  });

  it('decision: a PM approves, once', async () => {
    const res = await patch('PM001', `/leave/${leaveId}/decision`, { approve: true, note: ' Enjoy ' }).expect(200);
    expect(res.body).toMatchObject({ status: 'APPROVED', review: 'Enjoy', reviewerId: 'PM001', reviewerName: 'Manager One' });
    expect(typeof res.body.reviewedAt).toBe('string');
    expect(fake.db.leaveDecisions).toHaveLength(1);
    await patch('PM001', `/leave/${leaveId}/decision`, { approve: false, note: 'late' }).expect(409);
    const mine = await get('BS1', '/leave/mine').expect(200);
    expect(mine.body.items[0].reviewerName).toBe('Manager One');
  });

  it('declined leave frees the dates again', async () => {
    const created = await post('BS2', '/leave', { ...LEAVE, start: '2026-12-01', end: '2026-12-02' }).expect(201);
    await patch('PM001', `/leave/${created.body.id}/decision`, { approve: false, note: 'Busy week' }).expect(200);
    await post('BS2', '/leave', { ...LEAVE, start: '2026-12-01', end: '2026-12-02' }).expect(201);
  });

  it('an approved leave shows as Leave in GET /attendance/erp; a pending one does not', async () => {
    const pending = await post('BS1', '/leave', { ...LEAVE, start: '2026-11-19', end: '2026-11-19' }).expect(201);
    const approved = await post('BS1', '/leave', { ...LEAVE, start: '2026-11-23', end: '2026-11-23' }).expect(201);
    const before = await get('BS1', '/attendance/erp?from=2026-11-19&to=2026-11-23').expect(200);
    const statusOn = (body: { days: { date: string; status: string }[] }, date: string) => body.days.find((x) => x.date === date)?.status;
    expect(statusOn(before.body, '2026-11-19')).toBe('ABSENT'); // pending leave does not protect the day
    expect(statusOn(before.body, '2026-11-23')).toBe('ABSENT');
    await patch('PM001', `/leave/${approved.body.id}/decision`, { approve: true, note: 'ok' }).expect(200);
    const after = await get('BS1', '/attendance/erp?from=2026-11-19&to=2026-11-23').expect(200);
    expect(statusOn(after.body, '2026-11-23')).toBe('LEAVE');
    expect(statusOn(after.body, '2026-11-19')).toBe('ABSENT');
    expect(after.body.summary.leave).toBe(1);
    await patch('PM001', `/leave/${pending.body.id}/decision`, { approve: false, note: 'no' }).expect(200);
    const declined = await get('BS1', '/attendance/erp?from=2026-11-19&to=2026-11-23').expect(200);
    expect(statusOn(declined.body, '2026-11-19')).toBe('ABSENT'); // declined leave does not protect the day
  });
});

describe('reconciliation', () => {
  let reconId: string;

  it('a trainee creates a request (201, dates sorted)', async () => {
    const res = await post('BS1', '/reconciliation', { dates: ['2026-11-20', '2026-11-18'], reason: ' Machine was down ' }).expect(201);
    reconId = res.body.id;
    expect(res.body).toMatchObject({
      traineeUserId: 'BS1',
      traineeName: 'Trainee One',
      dates: ['2026-11-18', '2026-11-20'],
      recordRef: 'dates:2026-11-18,2026-11-20',
      reason: 'Machine was down',
      status: 'OPEN',
      resolvedAt: null,
      resolvedById: null,
      resolvedByName: null,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/email|@/);
  });

  it('400 on bad input', async () => {
    const bad = (body: object) => post('BS2', '/reconciliation', { dates: ['2026-11-20'], reason: 'r', ...body }).expect(400);
    await bad({ dates: [] });
    await bad({ dates: 'x' });
    await bad({ dates: ['2026-11-25'] }); // future
    await bad({ dates: ['2026-02-30'] });
    await bad({ dates: [20261120] });
    await bad({ dates: ['2026-11-20', '2026-11-20'] });
    await bad({ reason: '' });
    await bad({ reason: 'x'.repeat(1001) });
    await post('BS2', '/reconciliation', undefined).expect(400);
    await post('BS2', '/reconciliation', { dates: ['2026-11-24'], reason: 'today is fine' }).expect(201);
  });

  it('409 when a date is already in an own open request; other users are not affected', async () => {
    await post('BS1', '/reconciliation', { dates: ['2026-11-20', '2026-11-21'], reason: 'again' }).expect(409);
    await post('BS3', '/reconciliation', { dates: ['2026-11-20'], reason: 'mine' }).expect(201);
  });

  it('the trainee sees own requests only; every PM of the workspace sees every user; another workspace sees none', async () => {
    const mine = await get('BS1', '/reconciliation/mine').expect(200);
    expect(mine.body.items).toHaveLength(1);
    const pm1 = await get('PM001', '/reconciliation').expect(200);
    expect(pm1.body.items.map((i: { traineeUserId: string }) => i.traineeUserId).sort()).toEqual(['BS1', 'BS2', 'BS3']);
    const pm2 = await get('PM002', '/reconciliation').expect(200);
    expect(pm2.body.items.map((i: { traineeUserId: string }) => i.traineeUserId).sort()).toEqual(['BS1', 'BS2', 'BS3']);
    expect((await get('PMX', '/reconciliation').expect(200)).body.items).toEqual([]);
    expect((await get('PM001', '/reconciliation?status=RESOLVED').expect(200)).body.items).toEqual([]);
    await get('PM001', '/reconciliation?status=NOPE').expect(400);
  });

  it('resolve: a PM of another workspace and an unknown id get 404, and nothing changes', async () => {
    await patch('PMX', `/reconciliation/${reconId}/resolve`).expect(404);
    await patch('PM001', '/reconciliation/nope/resolve').expect(404);
  });

  it('resolve: a PM resolves once, attendance rows are not touched', async () => {
    const before = JSON.stringify(fake.db.attendance);
    const res = await patch('PM001', `/reconciliation/${reconId}/resolve`).expect(200);
    expect(res.body).toMatchObject({ status: 'RESOLVED', resolvedById: 'PM001', resolvedByName: 'Manager One' });
    expect(res.body.resolvedAt).toBe(NOW.toISOString());
    await patch('PM001', `/reconciliation/${reconId}/resolve`).expect(409);
    expect(JSON.stringify(fake.db.attendance)).toBe(before);
  });

  it('a resolved request frees its dates', async () => {
    await post('BS1', '/reconciliation', { dates: ['2026-11-20'], reason: 'second try' }).expect(201);
  });

  it('resolve: another PM of the workspace resolves a request of a user PM001 created, and is recorded as the resolver', async () => {
    const created = await post('BS2', '/reconciliation', { dates: ['2026-11-10'], reason: 'peer resolves' }).expect(201);
    const res = await patch('PM002', `/reconciliation/${created.body.id}/resolve`).expect(200);
    expect(res.body).toMatchObject({ status: 'RESOLVED', resolvedById: 'PM002', resolvedByName: 'Manager Two' });
  });
});

describe('leave decision: the streak refresh (growth-core)', () => {
  const create = async (who: string, start: string, end: string) =>
    (await post(who, '/leave', { ...LEAVE, start, end }).expect(201)).body.id as string;

  it('an approval refreshes the streak of that user once, after the leave is saved as APPROVED', async () => {
    const id = await create('BS2', '2026-12-14', '2026-12-15');
    growth.afterStreakChange.mockClear();
    let statusSeen: string | undefined;
    growth.afterStreakChange.mockImplementationOnce(async () => {
      statusSeen = fake.db.leave.find((x) => x['id'] === id)?.['status'];
    });
    await patch('PM001', `/leave/${id}/decision`, { approve: true, note: 'ok' }).expect(200);
    expect(growth.afterStreakChange).toHaveBeenCalledTimes(1);
    expect(growth.afterStreakChange).toHaveBeenCalledWith('w1', 'BS2');
    expect(statusSeen).toBe('APPROVED');
  });

  it('another PM of the workspace approves leave of a user PM001 created, and is recorded as the reviewer', async () => {
    const id = await create('BS2', '2026-12-28', '2026-12-28');
    const res = await patch('PM002', `/leave/${id}/decision`, { approve: true, note: 'from the second PM' }).expect(200);
    expect(res.body).toMatchObject({ status: 'APPROVED', reviewerId: 'PM002', reviewerName: 'Manager Two' });
  });

  it('a decline does not refresh the streak', async () => {
    const id = await create('BS2', '2026-12-17', '2026-12-17');
    growth.afterStreakChange.mockClear();
    await patch('PM001', `/leave/${id}/decision`, { approve: false, note: 'no' }).expect(200);
    expect(growth.afterStreakChange).not.toHaveBeenCalled();
  });

  it('a refused decision (second decision, another workspace, bad input) does not refresh the streak', async () => {
    const id = await create('BS2', '2026-12-21', '2026-12-21');
    await patch('PM001', `/leave/${id}/decision`, { approve: true, note: 'ok' }).expect(200);
    growth.afterStreakChange.mockClear();
    await patch('PM001', `/leave/${id}/decision`, { approve: true, note: 'again' }).expect(409);
    await patch('PMX', `/leave/${id}/decision`, { approve: true, note: 'x' }).expect(404);
    await patch('PM001', `/leave/${id}/decision`, { approve: true }).expect(400);
    expect(growth.afterStreakChange).not.toHaveBeenCalled();
  });
});

describe('no invented limits (decision of the project owner)', () => {
  it('leave: a long period and a start far in the past are accepted', async () => {
    const long = await post('BS3', '/leave', { start: '2027-01-01', end: '2027-03-31', type: 'Annual', reason: 'Long trip' }).expect(201);
    expect(long.body).toMatchObject({ days: 90, type: 'Annual' });
    await post('BS3', '/leave', { start: '2026-01-05', end: '2026-01-06', type: 'Other approved', reason: 'Old' }).expect(201);
  });

  it('reconciliation: more than 31 dates and old dates are accepted', async () => {
    const many = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 7, 1 + i)).toISOString().slice(0, 10));
    const res = await post('BS2', '/reconciliation', { dates: many, reason: 'Whole period' }).expect(201);
    expect(res.body.dates).toHaveLength(40);
    expect(res.body.recordRef.startsWith('dates:2026-08-01,')).toBe(true);
    await post('BS3', '/reconciliation', { dates: ['2026-01-02'], reason: 'Old date' }).expect(201);
  });
});
