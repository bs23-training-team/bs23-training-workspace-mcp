import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDays, dayOfWeek, todayDhaka } from '../../../../../src/modules/attendance/calc/dhaka-date.js';
import { WEEKEND_DAYS } from '../../../../../src/modules/attendance/calc/constants.js';
import { DummyErpClient } from '../../../../../src/modules/attendance/erp/dummy-erp.client.js';

const NOW = new Date('2026-11-24T04:00:00Z'); // 10:00 in Dhaka, Tuesday
const cfg = (values: Record<string, string> = {}) => ({
  get: (key: string, fallback?: string) => values[key] ?? fallback,
});
const make = (values: Record<string, string> = {}) =>
  new DummyErpClient(cfg(values) as never, () => NOW);
const RANGE = { from: '2026-10-01', to: '2026-11-30' };

afterEach(() => vi.useRealTimers());

describe('DummyErpClient', () => {
  it('is a SAMPLE client', () => {
    expect(make().mode).toBe('SAMPLE');
  });

  it('gives the same output twice for the same input', async () => {
    const a = await make().fetchAttendance(RANGE);
    const b = await make().fetchAttendance(RANGE);
    expect(a.length).toBeGreaterThan(0);
    expect(a).toEqual(b);
    expect(await make().fetchHolidays(RANGE)).toEqual(await make().fetchHolidays(RANGE));
  });

  it('stays inside the window: previous month start up to yesterday, never future', async () => {
    const rows = await make().fetchAttendance({ from: '2000-01-01', to: '2100-01-01' });
    const dates = rows.map((r) => r.date).sort();
    expect(dates[0]! >= '2026-10-01').toBe(true);
    expect(dates.at(-1)! <= addDays(todayDhaka(NOW), -1)).toBe(true);
    expect(dates.every((d) => d < todayDhaka(NOW))).toBe(true);
  });

  it('has no rows on Friday, Saturday or holidays', async () => {
    const c = make();
    const rows = await c.fetchAttendance(RANGE);
    const holidays = (await c.fetchHolidays(RANGE)).map((h) => h.date);
    for (const r of rows) {
      expect(WEEKEND_DAYS).not.toContain(dayOfWeek(r.date));
      expect(holidays).not.toContain(r.date);
    }
  });

  it('has two sample holidays with the Sample holiday: prefix', async () => {
    const holidays = await make().fetchHolidays(RANGE);
    expect(holidays).toHaveLength(2);
    for (const h of holidays) expect(h.name.startsWith('Sample holiday:')).toBe(true);
  });

  it('has DUMMY-001..004 and DUMMY-900', async () => {
    const ids = new Set((await make().fetchAttendance(RANGE)).map((r) => r.employeeId));
    for (const id of ['DUMMY-001', 'DUMMY-002', 'DUMMY-003', 'DUMMY-004', 'DUMMY-900']) {
      expect(ids.has(id)).toBe(true);
    }
  });

  it('uses a different pattern per employee', async () => {
    const rows = await make().fetchAttendance(RANGE);
    const of = (id: string) => JSON.stringify(rows.filter((r) => r.employeeId === id));
    expect(of('DUMMY-001')).not.toEqual(of('DUMMY-002'));
  });

  it('has missing exits (null hours), office trips, late rows and gaps', async () => {
    const rows = await make().fetchAttendance(RANGE);
    for (const id of ['DUMMY-001', 'DUMMY-002', 'DUMMY-003', 'DUMMY-004']) {
      const mine = rows.filter((r) => r.employeeId === id);
      const missingExit = mine.filter((r) => r.entryTime && r.exitTime === null);
      expect(missingExit.length).toBeGreaterThanOrEqual(2);
      for (const r of missingExit) expect(r.hours).toBeNull();
      const trips = mine.filter((r) => r.isOfficeTrip);
      expect(trips.length).toBeGreaterThanOrEqual(1);
      for (const r of trips) {
        expect(r.entryTime).toBeNull();
        expect(r.exitTime).toBeNull();
        expect(r.hours).toBeNull();
      }
      expect(mine.some((r) => (r.lateMinutes ?? 0) > 0)).toBe(true);
    }
    // gaps: some working days have no row
    const days = new Set(rows.filter((r) => r.employeeId === 'DUMMY-001').map((r) => r.date));
    let workingDays = 0;
    const holidays = (await make().fetchHolidays(RANGE)).map((h) => h.date);
    for (let d = '2026-10-01'; d <= '2026-11-23'; d = addDays(d, 1)) {
      if (!WEEKEND_DAYS.includes(dayOfWeek(d)) && !holidays.includes(d)) workingDays++;
    }
    expect(days.size).toBeLessThan(workingDays);
  });

  it('formats times as HH:mm:ss and hours with one decimal', async () => {
    const rows = await make().fetchAttendance(RANGE);
    for (const r of rows) {
      if (r.entryTime) expect(r.entryTime).toMatch(/^\d{2}:\d{2}:\d{2}$/);
      if (r.exitTime) expect(r.exitTime).toMatch(/^\d{2}:\d{2}:\d{2}$/);
      if (r.hours !== null) expect(Math.round(r.hours * 10) / 10).toBe(r.hours);
    }
  });

  it('mode fail: both methods throw', async () => {
    const c = make({ ERP_DUMMY_MODE: 'fail' });
    await expect(c.fetchAttendance(RANGE)).rejects.toThrow();
    await expect(c.fetchHolidays(RANGE)).rejects.toThrow();
  });

  it('mode empty: both methods return []', async () => {
    const c = make({ ERP_DUMMY_MODE: 'empty' });
    expect(await c.fetchAttendance(RANGE)).toEqual([]);
    expect(await c.fetchHolidays(RANGE)).toEqual([]);
  });

  it('mode slow: waits 2 seconds, then answers normally', async () => {
    vi.useFakeTimers();
    const c = make({ ERP_DUMMY_MODE: 'slow' });
    let done = false;
    const p = c.fetchAttendance(RANGE).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect((await p).length).toBeGreaterThan(0);
  });

  it('throws at construction when NODE_ENV=production', () => {
    expect(() => make({ NODE_ENV: 'production' })).toThrow(/production/i);
  });
});
