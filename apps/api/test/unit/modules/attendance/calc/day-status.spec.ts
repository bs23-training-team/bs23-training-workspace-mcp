import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeDayStatuses,
  syncCoverage,
  type DayStatusInput,
  type DayStatusResult,
} from '../../../../../src/modules/attendance/calc/day-status.js';

const base: DayStatusInput = {
  from: '2026-11-16', // Monday
  to: '2026-11-16',
  today: '2026-11-24',
  user: { onboardDate: '2026-11-01', departureDate: null },
  hasErpMapping: true,
  lastSuccessfulSyncAt: '2026-11-24T02:00:00Z',
  attendance: [],
  holidays: [],
  leaveRequests: [],
};
const row = (over: Partial<DayStatusInput['attendance'][number]> = {}) => ({
  date: '2026-11-16',
  source: 'ERP' as const,
  isOfficeTrip: false,
  entryTime: '09:00:00',
  exitTime: '18:00:00',
  hours: 8.0 as number | null,
  ...over,
});
const run = (over: Partial<DayStatusInput> = {}): DayStatusResult => computeDayStatuses({ ...base, ...over });
const first = (over: Partial<DayStatusInput> = {}) => run(over).days[0]!;

describe('golden cases', () => {
  const file = fileURLToPath(new URL('../../../../../src/modules/attendance/docs/day-status-golden-cases.json', import.meta.url));
  const golden = JSON.parse(readFileSync(file, 'utf8')) as {
    cases: { name: string; input: DayStatusInput; expected: { days: Record<string, unknown>[]; summary: unknown } }[];
  };
  it('has cases', () => expect(golden.cases.length).toBeGreaterThanOrEqual(8));
  for (const c of golden.cases) {
    it(c.name, () => {
      const result = computeDayStatuses(c.input);
      expect(result.days).toHaveLength(c.expected.days.length);
      c.expected.days.forEach((d, i) => expect(result.days[i]).toMatchObject(d));
      expect(result.summary).toEqual(c.expected.summary);
    });
  }
});

describe('status table (guide 4.2), first match wins', () => {
  it('1 PM_ENTERED row is MANUAL (even with office trip)', () => {
    expect(first({ attendance: [row({ source: 'PM_ENTERED', isOfficeTrip: true })] }).status).toBe('MANUAL');
  });
  it('2 office trip row is OFFICE_TRIP (even with entry time)', () => {
    expect(first({ attendance: [row({ isOfficeTrip: true })] }).status).toBe('OFFICE_TRIP');
  });
  it('3 known entry time is PRESENT', () => {
    expect(first({ attendance: [row()] }).status).toBe('PRESENT');
  });
  it('4 row without entry time is ENTRY_UNKNOWN', () => {
    expect(first({ attendance: [row({ entryTime: null, exitTime: null, hours: null })] }).status).toBe('ENTRY_UNKNOWN');
  });
  it('5 no row today is IN_PROGRESS (not Absent); approved leave today is LEAVE for an office user too', () => {
    expect(first({ from: '2026-11-24', to: '2026-11-24' }).status).toBe('IN_PROGRESS');
    expect(
      first({ from: '2026-11-24', to: '2026-11-24', leaveRequests: [{ startDate: '2026-11-24', endDate: '2026-11-24', status: 'APPROVED' }] }).status,
    ).toBe('LEAVE');
    expect(
      first({ from: '2026-11-24', to: '2026-11-24', leaveRequests: [{ startDate: '2026-11-24', endDate: '2026-11-24', status: 'PENDING' }] }).status,
    ).toBe('IN_PROGRESS');
  });
  it('5b a row today still counts', () => {
    expect(first({ from: '2026-11-24', to: '2026-11-24', attendance: [row({ date: '2026-11-24' })] }).status).toBe('PRESENT');
  });
  it('6 approved leave covers the day: LEAVE', () => {
    expect(first({ leaveRequests: [{ startDate: '2026-11-15', endDate: '2026-11-17', status: 'APPROVED' }] }).status).toBe('LEAVE');
  });
  describe('7 WFH (online user)', () => {
    const online = { onboardDate: '2026-11-01', departureDate: null, attendanceMode: 'ONLINE' as const };
    it('no record, no approved leave: WFH, counted in the summary, even without a sync or mapping', () => {
      const r = run({ user: online, lastSuccessfulSyncAt: null, hasErpMapping: false });
      expect(r.days[0]!.status).toBe('WFH');
      expect(r.summary).toMatchObject({ wfh: 1, absent: 0, notSynced: 0, workingDays: 1 });
    });
    it('a record wins over WFH', () => {
      expect(first({ user: online, attendance: [row()] }).status).toBe('PRESENT');
      expect(first({ user: online, attendance: [row({ source: 'PM_ENTERED' })] }).status).toBe('MANUAL');
    });
    it('approved leave wins over WFH; pending leave does not', () => {
      const leave = (status: 'APPROVED' | 'PENDING') => [{ startDate: '2026-11-16', endDate: '2026-11-16', status }];
      expect(first({ user: online, leaveRequests: leave('APPROVED') }).status).toBe('LEAVE');
      expect(first({ user: online, leaveRequests: leave('PENDING') }).status).toBe('WFH');
    });
    it('outside the training period, on a weekend and on a holiday: not WFH', () => {
      expect(first({ user: { ...online, onboardDate: '2026-11-17' } }).status).toBe('OUT_OF_PERIOD');
      expect(first({ from: '2026-11-21', to: '2026-11-21', user: online }).status).toBe('WEEKEND');
      expect(first({ user: online, holidays: [{ date: '2026-11-16', name: 'H' }] }).status).toBe('HOLIDAY');
    });
    it('today without a record is WFH (an office user is IN_PROGRESS); approved leave today is LEAVE', () => {
      const today = { from: '2026-11-24', to: '2026-11-24' };
      expect(first({ ...today, user: online }).status).toBe('WFH');
      expect(first({ ...today }).status).toBe('IN_PROGRESS');
      expect(first({ ...today, user: online, leaveRequests: [{ startDate: '2026-11-24', endDate: '2026-11-24', status: 'APPROVED' }] }).status).toBe('LEAVE');
    });
    it('an office user (default) never gets WFH, and the summary shows 0, not null', () => {
      const r = run({ lastSuccessfulSyncAt: null });
      expect(r.summary.wfh).toBe(0);
      expect(r.days.map((d) => d.status as string)).not.toContain('WFH');
    });
  });
  describe('lateMinutes', () => {
    it('returns the stored value; null when the row has none or there is no row', () => {
      expect(first({ attendance: [row({ lateMinutes: 25 })] }).lateMinutes).toBe(25);
      expect(first({ attendance: [row({ lateMinutes: 0 })] }).lateMinutes).toBe(0);
      expect(first({ attendance: [row()] }).lateMinutes).toBeNull();
      expect(first().lateMinutes).toBeNull();
    });
    it('does not change the status: a late day is still PRESENT', () => {
      expect(first({ attendance: [row({ lateMinutes: 90 })] }).status).toBe('PRESENT');
    });
  });
  it('8 no successful sync: NOT_SYNCED', () => {
    expect(first({ lastSuccessfulSyncAt: null }).status).toBe('NOT_SYNCED');
  });
  it('8b no ERP mapping: NOT_SYNCED', () => {
    expect(first({ hasErpMapping: false }).status).toBe('NOT_SYNCED');
  });
  it('8c day outside coverage: NOT_SYNCED', () => {
    expect(first({ lastSuccessfulSyncAt: '2026-11-16T02:00:00Z' }).status).toBe('NOT_SYNCED'); // covers up to 15 Nov
  });
  it('9 working day, no row, no leave, covered: ABSENT', () => {
    expect(first().status).toBe('ABSENT');
  });
});

describe('absent guards', () => {
  it('pending or declined leave does not protect the day', () => {
    for (const status of ['PENDING', 'DECLINED'] as const) {
      expect(first({ leaveRequests: [{ startDate: '2026-11-16', endDate: '2026-11-16', status }] }).status).toBe('ABSENT');
    }
  });
  it('no Absent on Friday or Saturday', () => {
    const r = run({ from: '2026-11-20', to: '2026-11-21' });
    expect(r.days.map((d) => d.status)).toEqual(['WEEKEND', 'WEEKEND']);
  });
  it('Sunday is a working day (weekend is Friday and Saturday)', () => {
    expect(first({ from: '2026-11-22', to: '2026-11-22' }).kind).toBe('WORKING');
  });
  it('no Absent on a holiday', () => {
    const d = first({ holidays: [{ date: '2026-11-16', name: 'Sample holiday: X' }] });
    expect(d).toMatchObject({ kind: 'HOLIDAY', status: 'HOLIDAY', holidayName: 'Sample holiday: X' });
  });
  it('no Absent before onboarding or after departure', () => {
    expect(first({ user: { onboardDate: '2026-11-17', departureDate: null } }).status).toBe('OUT_OF_PERIOD');
    expect(first({ user: { onboardDate: '2026-11-01', departureDate: '2026-11-15' } }).status).toBe('OUT_OF_PERIOD');
  });
  it('departure day itself is inside the period', () => {
    expect(first({ user: { onboardDate: '2026-11-01', departureDate: '2026-11-16' } }).status).toBe('ABSENT');
  });
  it('missing exit time: not Absent, workHours null (also with stored 0.0)', () => {
    const d = first({ attendance: [row({ exitTime: null, hours: 0.0 })] });
    expect(d).toMatchObject({ status: 'PRESENT', workStatus: 'CHECKOUT_UNKNOWN', workHours: null, exitTime: null });
  });
  it('an approved leave day that has a row: the row wins', () => {
    expect(
      first({ attendance: [row()], leaveRequests: [{ startDate: '2026-11-16', endDate: '2026-11-16', status: 'APPROVED' }] }).status,
    ).toBe('PRESENT');
  });
  it('complete day keeps the stored hours and never calculates them', () => {
    expect(first({ attendance: [row({ hours: null })] })).toMatchObject({ workStatus: 'COMPLETE', workHours: null });
    expect(first({ attendance: [row({ hours: 7.7 })] })).toMatchObject({ workStatus: 'COMPLETE', workHours: 7.7 });
  });
  it('clips the range at today', () => {
    const r = run({ from: '2026-11-23', to: '2026-12-31' });
    expect(r.days.map((d) => d.date)).toEqual(['2026-11-23', '2026-11-24']);
    expect(run({ from: '2026-11-25', to: '2026-11-30' }).days).toEqual([]);
  });
});

describe('syncCoverage', () => {
  it('is null without a successful run', () => expect(syncCoverage(null)).toBeNull());
  it('ends the day before the Dhaka date of finishedAt, starts at the previous month start', () => {
    expect(syncCoverage('2026-11-24T02:00:00Z')).toEqual({ from: '2026-10-01', to: '2026-11-23' });
  });
  it('uses the Dhaka date (UTC+6): 20:00Z on 23 Nov is 24 Nov in Dhaka', () => {
    expect(syncCoverage('2026-11-23T20:00:00Z')).toEqual({ from: '2026-10-01', to: '2026-11-23' });
  });
  it('handles a January run', () => {
    expect(syncCoverage('2027-01-05T02:00:00Z')).toEqual({ from: '2026-12-01', to: '2027-01-04' });
  });
});

describe('invariants over generated cases', () => {
  function rng(seed: number) {
    let s = seed;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  const pick = <T,>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
  const day = (n: number): string => new Date(Date.UTC(2026, 9, 1 + n)).toISOString().slice(0, 10); // from 1 Oct

  function generate(seed: number): DayStatusInput {
    const r = rng(seed);
    const attendance: DayStatusInput['attendance'] = [];
    for (let i = 0; i < 60; i++) {
      if (r() < 0.6) {
        const kind = r();
        attendance.push({
          date: day(i),
          source: r() < 0.1 ? 'PM_ENTERED' : 'ERP',
          isOfficeTrip: kind < 0.1,
          entryTime: kind < 0.2 ? null : '09:00:00',
          exitTime: kind < 0.3 ? null : '18:00:00',
          hours: kind < 0.3 ? (r() < 0.5 ? 0 : null) : 8.0,
        });
      }
    }
    const leaveStart = Math.floor(r() * 50);
    return {
      from: day(Math.floor(r() * 10)),
      to: day(40 + Math.floor(r() * 30)),
      today: day(35 + Math.floor(r() * 20)),
      user: {
        onboardDate: r() < 0.5 ? null : day(Math.floor(r() * 20)),
        departureDate: r() < 0.5 ? null : day(30 + Math.floor(r() * 25)),
        attendanceMode: r() < 0.4 ? ('ONLINE' as const) : ('PHYSICAL' as const),
      },
      hasErpMapping: r() < 0.85,
      lastSuccessfulSyncAt: r() < 0.2 ? null : `${day(30 + Math.floor(r() * 25))}T02:00:00Z`,
      attendance,
      holidays: r() < 0.5 ? [{ date: day(Math.floor(r() * 50)), name: 'Sample holiday: G' }] : [],
      leaveRequests: [
        { startDate: day(leaveStart), endDate: day(leaveStart + Math.floor(r() * 4)), status: pick(r, ['PENDING', 'APPROVED', 'DECLINED'] as const) },
      ],
    };
  }

  it('holds for 300 generated inputs', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const input = generate(seed);
      const { days, summary: s } = computeDayStatuses(input);
      expect(s.present + s.wfh + s.manual + s.leave + s.absent + s.officeTrip + s.entryUnknown + s.notSynced + s.inProgress).toBe(s.workingDays);
      expect(s.totalDays).toBe(days.length);
      expect(s.workingDays).toBe(days.filter((d) => d.kind === 'WORKING').length);
      expect(s.weekendAndHolidayDays).toBe(days.filter((d) => d.kind === 'WEEKEND' || d.kind === 'HOLIDAY').length);
      expect(s.wfh).toBe(days.filter((d) => d.status === 'WFH').length);
      for (const d of days) {
        expect(d.date <= input.today).toBe(true);
        if (d.status === 'WFH') {
          expect(input.user.attendanceMode).toBe('ONLINE');
          expect(input.attendance.some((a) => a.date === d.date)).toBe(false);
        }
        if (input.user.attendanceMode === 'ONLINE') expect(['ABSENT', 'NOT_SYNCED', 'IN_PROGRESS']).not.toContain(d.status);
        if (d.status === 'ABSENT') {
          expect(d.kind).toBe('WORKING');
          expect(d.date).not.toBe(input.today);
          expect(input.hasErpMapping).toBe(true);
          expect(input.attendance.some((a) => a.date === d.date)).toBe(false);
        }
        if (d.kind !== 'WORKING') expect(['WEEKEND', 'HOLIDAY', 'OUT_OF_PERIOD']).toContain(d.status);
      }
    }
  });

  it('is deterministic', () => {
    const input = generate(7);
    expect(computeDayStatuses(input)).toEqual(computeDayStatuses(input));
  });

  it('does not change its input', () => {
    const input = generate(11);
    const copy = JSON.stringify(input);
    computeDayStatuses(input);
    expect(JSON.stringify(input)).toBe(copy);
  });
});
