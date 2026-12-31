import { describe, expect, it } from 'vitest';
import { addDays, dayOfWeek, daysInclusive, firstDayOfPreviousMonth, isValidYmd, todayDhaka } from '../../../../../src/modules/attendance/calc/dhaka-date.js';

describe('dhaka-date', () => {
  it('todayDhaka uses UTC+6', () => {
    expect(todayDhaka(new Date('2026-11-23T17:59:59Z'))).toBe('2026-11-23');
    expect(todayDhaka(new Date('2026-11-23T18:00:00Z'))).toBe('2026-11-24');
  });
  it('addDays crosses month and year ends', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });
  it('dayOfWeek: Saturday 6, Sunday 0', () => {
    expect(dayOfWeek('2026-11-21')).toBe(6);
    expect(dayOfWeek('2026-11-22')).toBe(0);
  });
  it('firstDayOfPreviousMonth', () => {
    expect(firstDayOfPreviousMonth('2026-11-24')).toBe('2026-10-01');
    expect(firstDayOfPreviousMonth('2027-01-05')).toBe('2026-12-01');
  });
  it('isValidYmd rejects impossible and badly formed dates without throwing', () => {
    expect(isValidYmd('2026-11-24')).toBe(true);
    for (const bad of ['2026-13-45', '2026-02-30', '2026-1-5', 'abc', '', '2026-11-24T00:00:00Z', '0000-00-00']) {
      expect(isValidYmd(bad)).toBe(false);
    }
  });
  it('daysInclusive counts both ends', () => {
    expect(daysInclusive('2026-11-01', '2026-11-01')).toBe(1);
    expect(daysInclusive('2026-11-01', '2026-11-30')).toBe(30);
  });
});
