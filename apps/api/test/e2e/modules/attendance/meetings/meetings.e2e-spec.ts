import { type CanActivate, type ExecutionContext, type INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { JwtAuthGuard } from '../../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { createFakePrisma } from '../../../../support/modules/attendance/sync/fake-prisma.js';
import { MeetingsController } from '../../../../../src/modules/attendance/meetings/meetings.controller.js';
import { MeetingsService } from '../../../../../src/modules/attendance/meetings/meetings.service.js';
import { configureApp } from '../../../../../src/config/configure-app.js';

// Real controller, service and RolesGuard. Fake: the database and the login guard (x-test-user header).
const ACTORS: Record<string, { sub: string; workspaceId: string; role: 'PM' | 'USER' }> = {
  PM001: { sub: 'PM001', workspaceId: 'w1', role: 'PM' },
  PM002: { sub: 'PM002', workspaceId: 'w1', role: 'PM' },
  PMX: { sub: 'PMX', workspaceId: 'w2', role: 'PM' },
  BS1: { sub: 'BS1', workspaceId: 'w1', role: 'USER' },
  BS2: { sub: 'BS2', workspaceId: 'w1', role: 'USER' },
  BS3: { sub: 'BS3', workspaceId: 'w1', role: 'USER' },
  BS4: { sub: 'BS4', workspaceId: 'w1', role: 'USER' },
  BS5: { sub: 'BS5', workspaceId: 'w1', role: 'USER' },
  BSX: { sub: 'BSX', workspaceId: 'w2', role: 'USER' },
  BADROLE: { sub: 'X', workspaceId: 'w1', role: 'ADMIN' as 'PM' },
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
const Q = 'from=2026-11-16&to=2026-11-24';

let app: INestApplication;
let fake: ReturnType<typeof createFakePrisma>;

const get = (who: string | null, path: string) => {
  const r = request(app.getHttpServer()).get(path);
  return who ? r.set('x-test-user', who) : r;
};
const ids = (body: { items: { id: string }[] }) => body.items.map((i) => i.id);

beforeAll(async () => {
  fake = createFakePrisma();
  const user = (userId: string, name: string, workspaceId: string, pmId: string) =>
    fake.db.users.push({ userId, name, workspaceId, pmId, email: `${userId}@secret.test`, onboardDate: d('2026-11-01'), departureDate: null, archivedAt: null });
  user('BS1', 'Trainee One', 'w1', 'PM001');
  user('BS2', 'Trainee Two', 'w1', 'PM001');
  user('BS3', 'Trainee Three', 'w1', 'PM002');
  user('BS4', 'Trainee Four', 'w1', 'PM001'); // no blocker notes
  user('BS5', 'Trainee Five', 'w1', 'PM002'); // a note with a private remark
  user('BSX', 'Trainee Other Workspace', 'w2', 'PMX');

  const cell = (workspaceId: string, userId: string, date: string, column: string, value: string) =>
    fake.db.dsCells.push({ id: `${workspaceId}-${userId}-${date}-${column}`, workspaceId, weekId: 'wk', userId, date: d(date), column, value });
  cell('w1', 'BS1', '2026-11-17', 'BLOCKERS', 'Did not attend the DS meeting');
  cell('w1', 'BS1', '2026-11-18', 'BLOCKERS', 'DS file not updated on time; joined the DS meeting late');
  cell('w1', 'BS1', '2026-11-19', 'BLOCKERS', 'Waiting for API access'); // unrelated: no record
  cell('w1', 'BS1', '2026-11-20', 'TODAY', 'Did not attend the DS meeting'); // another column: never read
  cell('w1', 'BS1', '2026-10-01', 'BLOCKERS', 'Did not attend the DS meeting'); // outside the range
  cell('w1', 'BS2', '2026-11-16', 'BLOCKERS', "didn't join the DS meeting on time");
  cell('w1', 'BS3', '2026-11-16', 'BLOCKERS', 'missed the DS meeting');
  cell('w1', 'BS5', '2026-11-19', 'BLOCKERS', 'Did not attend the DS meeting. Private remark: on a performance plan');
  cell('w2', 'BSX', '2026-11-17', 'BLOCKERS', 'Did not attend the DS meeting');
  // Same user ID in another workspace: must never come back (workspaceId filter).
  cell('w2', 'BS1', '2026-11-21', 'BLOCKERS', 'Did not attend the DS meeting');

  const moduleRef = await Test.createTestingModule({
    controllers: [MeetingsController],
    providers: [MeetingsService, { provide: PrismaService, useValue: fake.prisma }],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(testGuard)
    .compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

describe('GET /attendance/meetings: result', () => {
  it('a trainee gets the derived records, newest first, in the documented shape', async () => {
    const res = await get('BS1', `/attendance/meetings?${Q}`).expect(200);
    expect(res.body.source).toBe('DS_SHEET_BLOCKERS');
    expect(res.body.note).toBe('Derived from the Blockers column of the DS sheet. There is no Teams API.');
    expect(res.body.trainee).toEqual({ userId: 'BS1', name: 'Trainee One' });
    expect(ids(res.body)).toEqual([
      'BS1|2026-11-18|FILE_NOT_UPDATED_ON_TIME',
      'BS1|2026-11-18|NOT_ON_TIME',
      'BS1|2026-11-17|NOT_ATTENDED',
    ]);
    expect(res.body.items[2]).toEqual({
      id: 'BS1|2026-11-17|NOT_ATTENDED',
      traineeUserId: 'BS1',
      traineeName: 'Trainee One',
      teamsIdentity: null,
      date: '2026-11-17',
      meeting: 'DS meeting',
      kind: 'NOT_ATTENDED',
      status: 'NOT_ATTENDED',
      scheduledStart: null,
      firstJoin: null,
      intervals: [],
      durationMinutes: null,
      lateMinutes: null,
      text: 'Did not attend the DS meeting',
      recordedBy: 'PM note',
    });
    expect(res.body.items[0].meeting).toBe('DS file');
    expect(res.body.items[1].meeting).toBe('DS meeting');
    expect(res.body.items[1].status).toBe('NOT_ON_TIME');
  });

  it('only the BLOCKERS column is read and unrelated notes give no record', async () => {
    const res = await get('BS1', `/attendance/meetings?${Q}`).expect(200);
    const dates = res.body.items.map((i: { date: string }) => i.date);
    expect(dates).not.toContain('2026-11-19'); // unrelated text
    expect(dates).not.toContain('2026-11-20'); // TODAY column
  });

  it('records outside the range are not returned', async () => {
    const res = await get('BS1', `/attendance/meetings?${Q}`).expect(200);
    expect(JSON.stringify(res.body)).not.toContain('2026-10-01');
    const narrow = await get('BS1', '/attendance/meetings?from=2026-11-18&to=2026-11-18').expect(200);
    expect(narrow.body.items).toHaveLength(2);
  });

  it('an empty result is an empty list, not an error', async () => {
    const res = await get('BS4', `/attendance/meetings?${Q}`).expect(200);
    expect(res.body.items).toEqual([]);
    expect(res.body.trainee).toEqual({ userId: 'BS4', name: 'Trainee Four' });
  });

  it('never returns an e-mail address', async () => {
    const res = await get('BS1', `/attendance/meetings?${Q}`).expect(200);
    expect(JSON.stringify(res.body)).not.toContain('@secret.test');
  });
});

describe('GET /attendance/meetings: access', () => {
  it('401 without a logged-in user', async () => {
    await get(null, `/attendance/meetings?${Q}`).expect(401);
  });

  it('403 for a role that is not PM or USER', async () => {
    await get('BADROLE', `/attendance/meetings?${Q}`).expect(403);
  });

  it('a trainee who sends another traineeId still gets only own data', async () => {
    const res = await get('BS1', `/attendance/meetings?traineeId=BS2&${Q}`).expect(200);
    expect(res.body.trainee.userId).toBe('BS1');
    expect(JSON.stringify(res.body)).not.toContain('BS2');
    const b = await get('BS2', `/attendance/meetings?${Q}`).expect(200);
    expect(ids(b.body)).toEqual(['BS2|2026-11-16|NOT_ON_TIME']);
  });

  it('a PM sees an own trainee', async () => {
    const res = await get('PM001', `/attendance/meetings?traineeId=BS2&${Q}`).expect(200);
    expect(ids(res.body)).toEqual(['BS2|2026-11-16|NOT_ON_TIME']);
  });

  it('a trainee reads only a fixed label, never the PM own words; the PM reads the full note', async () => {
    const mine = await get('BS5', `/attendance/meetings?${Q}`).expect(200);
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0]).toMatchObject({ kind: 'NOT_ATTENDED', text: 'Did not attend the DS meeting' });
    expect(JSON.stringify(mine.body)).not.toMatch(/private|performance/i);
    const pm = await get('PM002', `/attendance/meetings?traineeId=BS5&${Q}`).expect(200);
    expect(pm.body.items[0].text).toBe('Did not attend the DS meeting. Private remark: on a performance plan');
  });

  it('every PM can read the notes of a user of another PM (every PM sees every user)', async () => {
    await get('PM001', `/attendance/meetings?traineeId=BS3&${Q}`).expect(200);
    await get('PM002', `/attendance/meetings?traineeId=BS1&${Q}`).expect(200);
  });

  it('403 across workspaces, and no cell of another workspace comes back', async () => {
    await get('PM001', `/attendance/meetings?traineeId=BSX&${Q}`).expect(403);
    await get('PMX', `/attendance/meetings?traineeId=BS1&${Q}`).expect(403);
    const res = await get('BS1', '/attendance/meetings?from=2026-11-21&to=2026-11-21').expect(200);
    expect(res.body.items).toEqual([]); // the w2 cell of the same user ID is not read
  });

  it('403 for an unknown traineeId', async () => {
    await get('PM001', `/attendance/meetings?traineeId=NOPE&${Q}`).expect(403);
  });

  it('a PM without traineeId gets the notes of every active user of the workspace, with names and ids', async () => {
    const res = await get('PM001', `/attendance/meetings?${Q}`).expect(200);
    expect(res.body.trainee).toBeNull();
    expect(ids(res.body)).toEqual([
      'BS5|2026-11-19|NOT_ATTENDED',
      'BS1|2026-11-18|FILE_NOT_UPDATED_ON_TIME',
      'BS1|2026-11-18|NOT_ON_TIME',
      'BS1|2026-11-17|NOT_ATTENDED',
      'BS2|2026-11-16|NOT_ON_TIME',
      'BS3|2026-11-16|NOT_ATTENDED',
    ]);
    expect(res.body.items[4]).toMatchObject({ traineeUserId: 'BS2', traineeName: 'Trainee Two' });
    // The same answer for the other PM of the workspace; a PM of another workspace sees only their own workspace.
    expect(ids((await get('PM002', `/attendance/meetings?${Q}`).expect(200)).body)).toEqual(ids(res.body));
    expect(ids((await get('PMX', `/attendance/meetings?${Q}`).expect(200)).body)).toEqual(['BSX|2026-11-17|NOT_ATTENDED']);
  });
});

describe('GET /attendance/meetings: range', () => {
  it.each([
    ['missing from', 'to=2026-11-24'],
    ['missing to', 'from=2026-11-16'],
    ['not a date', 'from=abc&to=2026-11-24'],
    ['an impossible date', 'from=2026-13-45&to=2026-11-24'],
    ['from after to', 'from=2026-11-24&to=2026-11-16'],
    ['more than 62 days', 'from=2026-01-01&to=2026-11-24'],
  ])('400: %s', async (_name, qs) => {
    await get('BS1', `/attendance/meetings?${qs}`).expect(400);
  });

  it('exactly 62 days is accepted', async () => {
    await get('BS1', '/attendance/meetings?from=2026-09-24&to=2026-11-24').expect(200);
  });
});
