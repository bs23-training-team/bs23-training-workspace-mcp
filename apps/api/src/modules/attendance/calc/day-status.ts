import { WEEKEND_DAYS } from './constants.js';
import { addDays, dayOfWeek, firstDayOfPreviousMonth, todayDhaka } from './dhaka-date.js';

/**
 * THE one day-status calculation (guide section 4). Pure: no database, no clock, no I/O.
 * Every view and every other feature must call this. No other place may count Present, WFH or Absent.
 * All dates are 'YYYY-MM-DD' Dhaka days; times are 'HH:mm:ss' Dhaka clock times.
 */

type DayKind = 'WORKING' | 'WEEKEND' | 'HOLIDAY' | 'OUT_OF_PERIOD';

type DayStatus =
  | 'WEEKEND'
  | 'HOLIDAY'
  | 'OUT_OF_PERIOD'
  | 'MANUAL'
  | 'OFFICE_TRIP'
  | 'PRESENT'
  | 'ENTRY_UNKNOWN'
  | 'IN_PROGRESS'
  | 'LEAVE'
  | 'WFH'
  | 'NOT_SYNCED'
  | 'ABSENT';

type WorkStatus = 'COMPLETE' | 'CHECKOUT_UNKNOWN';

interface AttendanceRowInput {
  date: string;
  source: 'ERP' | 'PM_ENTERED';
  isOfficeTrip: boolean;
  entryTime: string | null;
  exitTime: string | null;
  hours: number | null;
  /** Stored late minutes, if the source gave them. Shown as is; the calculation never uses it. */
  lateMinutes?: number | null;
}

type AttendanceMode = 'PHYSICAL' | 'ONLINE';

interface LeaveInput {
  startDate: string;
  endDate: string;
  status: 'PENDING' | 'APPROVED' | 'DECLINED';
}

export interface DayStatusInput {
  from: string;
  to: string;
  today: string; // Dhaka date
  user: { onboardDate: string | null; departureDate: string | null; attendanceMode?: AttendanceMode };
  hasErpMapping: boolean;
  /** Finish time of the latest SUCCEEDED ERP SyncRun, or null when there is none. */
  lastSuccessfulSyncAt: string | Date | null;
  attendance: AttendanceRowInput[];
  holidays: { date: string; name: string }[];
  leaveRequests: LeaveInput[];
  /** Defaults to WEEKEND_DAYS. */
  weekendDays?: readonly number[];
}

export interface DayResult {
  date: string;
  kind: DayKind;
  status: DayStatus;
  /** Stored late minutes of the day's record. null when there is no record or the value is unknown. */
  lateMinutes: number | null;
  // Only for days that have an attendance row:
  entryTime?: string | null;
  exitTime?: string | null;
  workHours?: number | null;
  workStatus?: WorkStatus | null;
  isOfficeTrip?: boolean;
  source?: 'ERP' | 'PM_ENTERED';
  // Only for holidays:
  holidayName?: string | null;
}

interface DaySummary {
  totalDays: number;
  weekendAndHolidayDays: number;
  workingDays: number;
  present: number;
  wfh: number;
  manual: number;
  leave: number;
  absent: number;
  officeTrip: number;
  entryUnknown: number;
  notSynced: number;
  inProgress: number;
}

export interface DayStatusResult {
  days: DayResult[];
  summary: DaySummary;
}

/**
 * Dates the latest successful sync covers (guide 4.3): from the first day of the previous month
 * (counted from finishedAt) up to the day before the Dhaka date of finishedAt.
 * SyncRun stores no date window yet, so this is a stand-in (EP07 guide 4.3, accepted by the module owner; see the module README).
 */
export function syncCoverage(
  finishedAt: string | Date | null,
): { from: string; to: string } | null {
  if (!finishedAt) return null;
  const finishedDay = todayDhaka(new Date(finishedAt));
  return { from: firstDayOfPreviousMonth(finishedDay), to: addDays(finishedDay, -1) };
}

export function computeDayStatuses(input: DayStatusInput): DayStatusResult {
  const weekendDays = input.weekendDays ?? WEEKEND_DAYS;
  const to = input.to < input.today ? input.to : input.today; // never future days
  const coverage = syncCoverage(input.lastSuccessfulSyncAt);

  const rows = new Map(input.attendance.map((r) => [r.date, r]));
  const holidays = new Map(input.holidays.map((h) => [h.date, h.name]));
  const approved = input.leaveRequests.filter((l) => l.status === 'APPROVED'); // only APPROVED counts

  const online = input.user.attendanceMode === 'ONLINE';

  const days: DayResult[] = [];
  for (let date = input.from; date <= to; date = addDays(date, 1)) {
    days.push({ lateMinutes: null, ...resolveDay(date) });
  }

  function resolveDay(date: string): Omit<DayResult, 'lateMinutes'> & { lateMinutes?: number | null } {
    if (weekendDays.includes(dayOfWeek(date))) return { date, kind: 'WEEKEND', status: 'WEEKEND' };
    const holidayName = holidays.get(date);
    if (holidayName !== undefined) return { date, kind: 'HOLIDAY', status: 'HOLIDAY', holidayName };
    const { onboardDate, departureDate } = input.user;
    if ((onboardDate && date < onboardDate) || (departureDate && date > departureDate)) {
      return { date, kind: 'OUT_OF_PERIOD', status: 'OUT_OF_PERIOD' };
    }

    const row = rows.get(date);
    if (row) return { date, kind: 'WORKING', status: statusOfRow(row), ...workValues(row) };

    const onLeave = approved.some((l) => l.startDate <= date && date <= l.endDate);
    // Approved leave wins for every user, today included, as in the web day rule.
    if (onLeave) return { date, kind: 'WORKING', status: 'LEAVE' };
    // Today without a row: an office user is still in progress (the day has not ended).
    // An online user is already WFH.
    if (date === input.today && !online) return { date, kind: 'WORKING', status: 'IN_PROGRESS' };
    // Row 7 (WFH): no record, no approved leave, user in ONLINE mode. Needs no ERP sync.
    if (online) return { date, kind: 'WORKING', status: 'WFH' };
    const covered = coverage !== null && date >= coverage.from && date <= coverage.to;
    if (!input.hasErpMapping || !covered) return { date, kind: 'WORKING', status: 'NOT_SYNCED' };
    return { date, kind: 'WORKING', status: 'ABSENT' };
  }

  return { days, summary: summarize(days) };
}

function statusOfRow(row: AttendanceRowInput): DayStatus {
  if (row.source === 'PM_ENTERED') return 'MANUAL';
  if (row.isOfficeTrip) return 'OFFICE_TRIP';
  if (row.entryTime !== null) return 'PRESENT';
  return 'ENTRY_UNKNOWN';
}

/** Per-day work values (guide 4.6). Hours are never calculated here. */
function workValues(row: AttendanceRowInput): Partial<DayResult> {
  let workStatus: WorkStatus | null = null;
  let workHours: number | null = null;
  if (row.entryTime !== null && row.exitTime !== null) {
    workStatus = 'COMPLETE';
    workHours = row.hours;
  } else if (row.entryTime !== null) {
    workStatus = 'CHECKOUT_UNKNOWN'; // even if the stored hours is 0.0
  }
  return {
    lateMinutes: row.lateMinutes ?? null,
    entryTime: row.entryTime,
    exitTime: row.exitTime,
    workHours,
    workStatus,
    isOfficeTrip: row.isOfficeTrip,
    source: row.source,
  };
}

function summarize(days: DayResult[]): DaySummary {
  const count = (status: DayStatus): number => days.filter((d) => d.status === status).length;
  return {
    totalDays: days.length,
    weekendAndHolidayDays: days.filter((d) => d.kind === 'WEEKEND' || d.kind === 'HOLIDAY').length,
    workingDays: days.filter((d) => d.kind === 'WORKING').length,
    present: count('PRESENT'),
    wfh: count('WFH'),
    manual: count('MANUAL'),
    leave: count('LEAVE'),
    absent: count('ABSENT'),
    officeTrip: count('OFFICE_TRIP'),
    entryUnknown: count('ENTRY_UNKNOWN'),
    notSynced: count('NOT_SYNCED'),
    inProgress: count('IN_PROGRESS'),
  };
}
