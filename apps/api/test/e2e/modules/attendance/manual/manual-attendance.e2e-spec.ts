import { type CanActivate, type ExecutionContext, type INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { JwtAuthGuard } from '../../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { createFakePrisma } from '../../../../support/modules/attendance/sync/fake-prisma.js';
import { ManualAttendanceController } from '../../../../../src/modules/attendance/manual/manual-attendance.controller.js';
import { ManualAttendanceService } from '../../../../../src/modules/attendance/manual/manual-attendance.service.js';
import { configureApp } from '../../../../../src/config/configure-app.js';

const ACTORS: Record<string, { sub: string; workspaceId: string; role: 'PM' | 'USER' }> = {
  PM001: { sub: 'PM001', workspaceId: 'w1', role: 'PM' },
  PM002: { sub: 'PM002', workspaceId: 'w1', role: 'PM' },
  PMX: { sub: 'PMX', workspaceId: 'w2', role: 'PM' },
  BS1: { sub: 'BS1', workspaceId: 'w1', role: 'USER' },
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

let app: INestApplication;
let fake: ReturnType<typeof createFakePrisma>;
const post = (who: string | null, body: unknown) => {
  const r = request(app.getHttpServer()).post('/attendance/manual').send(body as object);
  return who ? r.set('x-test-user', who) : r;
};
const ok = { traineeUserId: 'BS1', date: '2026-11-17', entry: '09:30', exit: '17:30' };

beforeAll(async () => {
  fake = createFakePrisma();
  fake.db.users.push({ userId: 'BS1', name: 'One', workspaceId: 'w1', pmId: 'PM001', archivedAt: null, onboardDate: new Date('2026-11-02T00:00:00Z'), departureDate: new Date('2026-12-31T00:00:00Z') });
  fake.db.holidays.push({ id: 'h1', workspaceId: 'w1', date: new Date('2026-11-25T00:00:00Z'), name: 'Sample holiday' });
  fake.db.users.push({ userId: 'BS3', name: 'Three', workspaceId: 'w1', pmId: 'PM002', archivedAt: null });
  const moduleRef = await Test.createTestingModule({
    controllers: [ManualAttendanceController],
    providers: [ManualAttendanceService, { provide: PrismaService, useValue: fake.prisma }],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(testGuard)
    .compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
});
afterAll(async () => {
  await app.close();
});

describe('POST /attendance/manual', () => {
  it('401 without login, 403 for a trainee', async () => {
    await post(null, ok).expect(401);
    await post('BS1', ok).expect(403);
  });

  it('a PM saves a PM_ENTERED row with hours and late minutes', async () => {
    const res = await post('PM001', ok).expect(201);
    expect(res.body).toMatchObject({ traineeUserId: 'BS1', date: '2026-11-17', hours: 8, lateMinutes: 0, source: 'PM_ENTERED' });
    expect(fake.db.attendance).toHaveLength(1);
    expect(fake.db.attendance[0]).toMatchObject({ source: 'PM_ENTERED', enteredById: 'PM001', userId: 'BS1' });
  });

  it('409 when the date already has a record', async () => {
    await post('PM001', ok).expect(409);
    expect(fake.db.attendance).toHaveLength(1);
  });

  it('counts late minutes after 09:30, the same as the dummy ERP', async () => {
    const res = await post('PM001', { ...ok, date: '2026-11-19', entry: '09:45' }).expect(201);
    expect(res.body.lateMinutes).toBe(15);
  });

  it('409 when the unique index wins a race (P2002)', async () => {
    const original = fake.prisma.attendance.create;
    fake.prisma.attendance.create = (async () => {
      throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    }) as never;
    try {
      await post('PM001', { ...ok, date: '2026-11-23' }).expect(409);
    } finally {
      fake.prisma.attendance.create = original;
    }
  });

  it('a PM records attendance for a user another PM created, in the same workspace', async () => {
    const res = await post('PM001', { ...ok, traineeUserId: 'BS3', date: '2026-11-18' }).expect(201);
    expect(res.body).toMatchObject({ traineeUserId: 'BS3', source: 'PM_ENTERED' });
    expect(fake.db.attendance.find((a) => a['userId'] === 'BS3')).toMatchObject({ enteredById: 'PM001' });
  });

  it('403 for a PM of another workspace, and no row is written', async () => {
    const before = fake.db.attendance.length;
    await post('PMX', { ...ok, traineeUserId: 'BS3', date: '2026-11-19' }).expect(403);
    await post('PMX', { ...ok, date: '2026-11-19' }).expect(403);
    expect(fake.db.attendance).toHaveLength(before);
  });

  it('an entry without exit stores null hours', async () => {
    const res = await post('PM001', { ...ok, date: '2026-11-18', exit: '' }).expect(201);
    expect(res.body.hours).toBeNull();
    expect(res.body.exit).toBeNull();
  });

  it.each([
    ['missing entry', { ...ok, date: '2026-11-19', entry: '' }],
    ['bad date', { ...ok, date: '2026-13-40' }],
    ['exit before entry', { ...ok, date: '2026-11-19', exit: '09:00' }],
    ['weekend (Friday)', { ...ok, date: '2026-11-20' }],
    ['weekend (Saturday)', { ...ok, date: '2026-11-21' }],
    ['public holiday', { ...ok, date: '2026-11-25' }],
    ['before the onboard date', { ...ok, date: '2026-10-30' }],
    ['after the departure date', { ...ok, date: '2027-01-05' }],
    ['future date', { ...ok, date: '2999-01-01' }],
    ['bad time', { ...ok, date: '2026-11-19', entry: '9am' }],
  ])('400: %s', async (_n, body) => {
    await post('PM001', body).expect(400);
  });
});
