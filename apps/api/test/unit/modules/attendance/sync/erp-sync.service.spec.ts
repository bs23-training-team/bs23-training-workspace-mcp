import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { DummyErpClient } from '../../../../../src/modules/attendance/erp/dummy-erp.client.js';
import { AttendanceDevBootstrap } from '../../../../../src/modules/attendance/sync/dev-bootstrap.service.js';
import { ErpSyncService } from '../../../../../src/modules/attendance/sync/erp-sync.service.js';
import { createFakePrisma } from '../../../../support/modules/attendance/sync/fake-prisma.js';

const NOW = new Date('2026-11-24T04:00:00Z');
const WS = 'w1';
const RANGE = { workspaceId: WS, from: '2026-10-01', to: '2026-11-23' };
const cfg = (values: Record<string, string> = {}) => ({
  get: (key: string, fallback?: string) => values[key] ?? fallback,
});
const client = (values: Record<string, string> = {}) => new DummyErpClient(cfg(values) as never, () => NOW);

let fake: ReturnType<typeof createFakePrisma>;
const service = (c = client()) => new ErpSyncService(fake.prisma as never, c);

beforeEach(() => {
  fake = createFakePrisma();
  for (const [i, id] of ['BS23001', 'BS23002', 'BS23003', 'BS23004'].entries()) {
    fake.db.users.push({ userId: id, workspaceId: WS, pmId: i < 3 ? 'PM001' : 'PM002', archivedAt: null });
  }
  for (const [i, id] of ['DUMMY-001', 'DUMMY-002'].entries()) {
    fake.db.mappings.push({ id: `m${i}`, workspaceId: WS, userId: `BS2300${i + 1}`, kind: 'ERP', externalId: id, mappedById: 'PM001' });
  }
});

describe('ErpSyncService', () => {
  it('stores rows and a SUCCEEDED run for the ERP integration', async () => {
    const r = await service().run(RANGE);
    expect(r.status).toBe('SUCCEEDED');
    expect(r.recordsSynced).toBeGreaterThan(0);
    expect(fake.db.syncRuns).toHaveLength(1);
    expect(fake.db.syncRuns[0]).toMatchObject({ integrationKey: 'ERP', status: 'SUCCEEDED', recordsSynced: r.recordsSynced });
    expect(fake.db.attendance.every((a) => a['source'] === 'ERP' && a['syncedAt'])).toBe(true);
    expect(fake.db.holidays).toHaveLength(2);
  });

  it('running twice creates no duplicate rows', async () => {
    await service().run(RANGE);
    const rows = fake.db.attendance.length;
    const holidays = fake.db.holidays.length;
    await service().run(RANGE);
    expect(fake.db.attendance).toHaveLength(rows);
    expect(fake.db.holidays).toHaveLength(holidays);
    expect(new Set(fake.db.attendance.map((a) => `${a['userId']}|${a['date'].toISOString()}`)).size).toBe(rows);
  });

  it('never changes a PM_ENTERED row', async () => {
    const date = new Date('2026-11-18T00:00:00Z');
    const manual = { id: 'man', workspaceId: WS, userId: 'BS23001', date, entryTime: null, exitTime: null, hours: 7.5, lateMinutes: 0, isOfficeTrip: false, source: 'PM_ENTERED', enteredById: 'PM001', syncedAt: null };
    fake.db.attendance.push(manual);
    const before = JSON.stringify(manual);
    const r = await service().run(RANGE);
    expect(JSON.stringify(fake.db.attendance.find((a) => a['id'] === 'man'))).toBe(before);
    expect(fake.db.attendance.filter((a) => a['userId'] === 'BS23001' && a['date'].getTime() === date.getTime())).toHaveLength(1);
    expect(r.skippedManual).toBe(1);
  });

  it('skips DUMMY-900 (no mapping) and counts it', async () => {
    const records = await client().fetchAttendance(RANGE);
    const r = await service().run(RANGE);
    expect(r.skippedUnmapped).toBeGreaterThan(0);
    // DUMMY-003/004 are also unmapped in this test: only 001 and 002 are stored.
    const stored = records.filter((x) => x.employeeId === 'DUMMY-001' || x.employeeId === 'DUMMY-002').length;
    expect(r.recordsSynced).toBe(stored);
    expect(r.skippedUnmapped).toBe(records.length - stored);
    expect(fake.db.attendance.every((a) => ['BS23001', 'BS23002'].includes(a['userId']))).toBe(true);
  });

  it('mode fail: the run is FAILED and old rows stay', async () => {
    await service().run(RANGE);
    const before = JSON.stringify(fake.db.attendance);
    const r = await service(client({ ERP_DUMMY_MODE: 'fail' })).run(RANGE);
    expect(r.status).toBe('FAILED');
    expect(fake.db.syncRuns.at(-1)).toMatchObject({ status: 'FAILED' });
    expect(fake.db.syncRuns.at(-1)!['error']).toMatch(/fail mode/);
    expect(JSON.stringify(fake.db.attendance)).toBe(before);
  });

  it('stores a missing exit time as null (not 0)', async () => {
    await service().run(RANGE);
    const missing = fake.db.attendance.filter((a) => a['entryTime'] && a['exitTime'] === null);
    expect(missing.length).toBeGreaterThanOrEqual(2);
    for (const a of missing) expect(a['hours']).toBeNull();
    const withExit = fake.db.attendance.find((a) => a['exitTime']);
    expect(withExit!['exitTime']).toBeInstanceOf(Date);
    expect(withExit!['entryTime'].toISOString()).toMatch(/^1970-01-01T\d{2}:\d{2}:\d{2}\.000Z$/);
  });

  it('refuses a second run while one is RUNNING', async () => {
    fake.db.syncRuns.push({ id: 'r0', workspaceId: WS, integrationKey: 'ERP', status: 'RUNNING' });
    await expect(service().run(RANGE)).rejects.toBeInstanceOf(ConflictException);
    expect(fake.db.syncRuns).toHaveLength(1);
  });

  it('never creates a row for a missing day', async () => {
    const records = await client().fetchAttendance(RANGE);
    const r = await service().run(RANGE);
    expect(fake.db.attendance).toHaveLength(r.recordsSynced);
    const have = new Set(records.filter((x) => x.employeeId === 'DUMMY-001').map((x) => x.date));
    const stored = fake.db.attendance.filter((a) => a['userId'] === 'BS23001').map((a) => a['date'].toISOString().slice(0, 10));
    expect(new Set(stored)).toEqual(have);
  });

  it('stores the source lateMinutes', async () => {
    await service().run(RANGE);
    expect(fake.db.attendance.some((a) => a['lateMinutes'] > 0)).toBe(true);
  });
});

describe('AttendanceDevBootstrap', () => {
  const boot = (values: Record<string, string> = {}) => {
    const c = cfg(values);
    const sync = new ErpSyncService(fake.prisma as never, client());
    const b = new AttendanceDevBootstrap(fake.prisma as never, c as never, sync);
    b.now = () => NOW;
    return b;
  };

  beforeEach(() => {
    fake.db.mappings.length = 0;
  });

  it('maps four demo users, runs the sync once, and is safe to repeat', async () => {
    await boot().onApplicationBootstrap();
    expect(fake.db.mappings.map((m) => m['externalId']).sort((a, b) => a.localeCompare(b))).toEqual(['DUMMY-001', 'DUMMY-002', 'DUMMY-003', 'DUMMY-004']);
    expect(fake.db.mappings.find((m) => m['userId'] === 'BS23004')!['mappedById']).toBe('PM002');
    expect(fake.db.syncRuns).toHaveLength(1);
    const rows = fake.db.attendance.length;
    await boot().onApplicationBootstrap();
    expect(fake.db.mappings).toHaveLength(4);
    expect(fake.db.attendance).toHaveLength(rows);
  });

  it.each([
    [{ NODE_ENV: 'production' }],
    [{ ERP_PROVIDER: 'http' }],
    [{ ATTENDANCE_DUMMY_BOOT: 'false' }],
  ])('does nothing when disabled (%j)', async (values) => {
    await boot(values).onApplicationBootstrap();
    expect(fake.db.mappings).toHaveLength(0);
    expect(fake.db.syncRuns).toHaveLength(0);
  });

  it.each([
    ["postgresql://u:p@ep-example-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"],
    ["postgresql://u:p@db.example.com:5432/app"],
    ["not a url"],
  ])("does nothing when DATABASE_URL is not a local database (%s)", async (url) => {
    await boot({ DATABASE_URL: url }).onApplicationBootstrap();
    expect(fake.db.mappings).toHaveLength(0);
    expect(fake.db.syncRuns).toHaveLength(0);
    expect(fake.db.attendance).toHaveLength(0);
  });

  it.each([
    ["postgresql://bs23:pw@localhost:5433/bs23_dev"],
    ["postgresql://bs23:pw@127.0.0.1:5433/bs23_dev"],
    ["postgresql://bs23:pw@[::1]:5433/bs23_dev"],
  ])("runs when DATABASE_URL is local (%s)", async (url) => {
    await boot({ DATABASE_URL: url }).onApplicationBootstrap();
    expect(fake.db.syncRuns).toHaveLength(1);
  });

  it('does not crash when no demo user exists', async () => {
    fake.db.users.length = 0;
    await expect(boot().onApplicationBootstrap()).resolves.toBeUndefined();
    expect(fake.db.syncRuns).toHaveLength(0);
  });
});
