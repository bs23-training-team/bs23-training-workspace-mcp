// Pure dashboard rules: no database, no clock. Moved from the web's demo calculations.
import type { DashboardAttendanceTally, DashboardSector } from '@bs23/contracts';
import type { DayResult } from '../attendance/calc/day-status.js';

export const SECTORS: readonly DashboardSector[] = ['frontend', 'backend', 'fullstack', 'sqa', 'other'];

const SECTOR_OF: Record<string, DashboardSector> = {
  FRONTEND: 'frontend',
  BACKEND: 'backend',
  FULLSTACK: 'fullstack',
  QA: 'sqa',
  SQA: 'sqa',
  OTHER: 'other',
};

/** The sector of a user's position, or of a stored sector snapshot. */
export const sectorOf = (value: string): DashboardSector => SECTOR_OF[value] ?? 'other';

type DayKind = 'present' | 'late' | 'wfh' | 'absent' | 'leave' | 'notSynced';

/** What one day counts as. null: weekend, holiday or outside the training period. */
export function dayKind(day: DayResult): DayKind | null {
  switch (day.status) {
    case 'PRESENT':
    case 'MANUAL':
    case 'OFFICE_TRIP':
    case 'ENTRY_UNKNOWN':
      return (day.lateMinutes ?? 0) > 0 ? 'late' : 'present';
    case 'WFH':
      return 'wfh';
    case 'LEAVE':
      return 'leave';
    case 'ABSENT':
      return 'absent';
    case 'NOT_SYNCED':
    case 'IN_PROGRESS':
      return 'notSynced';
    default:
      return null;
  }
}

export function tallyDays(days: DayResult[]): DashboardAttendanceTally {
  const kinds = days.map(dayKind);
  const count = (kind: DayKind): number => kinds.filter((k) => k === kind).length;
  const present = count('present');
  const late = count('late');
  const wfh = count('wfh');
  const absent = count('absent');
  const leave = count('leave');
  const notSynced = count('notSynced');
  const attended = present + late + wfh;
  const counted = attended + absent;
  return {
    present,
    late,
    wfh,
    absent,
    leave,
    notSynced,
    workdays: counted + leave + notSynced,
    rate: counted ? Math.round((attended / counted) * 100) : null,
  };
}

/** A submitted evaluation's marks: the PM's marks when there are some, otherwise the plain score. */
export function evaluationMarks(e: {
  score: number | null;
  total: number | null;
  marksObtained: unknown;
  totalMarks: number | null;
}): { marks: number; total: number } | null {
  // Never one of each.
  const proctored = e.marksObtained !== null && e.totalMarks !== null;
  const marks = proctored ? Number(e.marksObtained) : e.score;
  const total = proctored ? e.totalMarks : e.total;
  return marks === null || !total ? null : { marks, total };
}
