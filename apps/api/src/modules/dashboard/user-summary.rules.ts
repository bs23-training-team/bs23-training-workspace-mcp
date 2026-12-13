import type { UserProgressSummary } from '@bs23/contracts';
import { WEEKEND_DAYS } from '../attendance/calc/constants.js';
import { addDays, dayOfWeek } from '../attendance/calc/dhaka-date.js';

/** The sprint window of the Users table: the last 14 days, today included (the same window as the sprint summary). */
const SPRINT_WINDOW_DAYS = 14;

export function sprintWindowStart(today: string): string {
  return addDays(today, -(SPRINT_WINDOW_DAYS - 1));
}

interface SprintInput {
  today: string;
  /** The user's onboarding date, 'YYYY-MM-DD'. Days before it are not workdays. */
  onboardDate: string;
  /** Public holidays inside the window, 'YYYY-MM-DD'. */
  holidays: ReadonlySet<string>;
  /** The days the user submitted, 'YYYY-MM-DD'. */
  submittedDates: readonly string[];
  tasks: readonly { done: boolean; verification: 'PENDING' | 'VERIFIED' | 'NOT_CONFIRMED' | null }[];
}

/** The sprint figures of one user for the last two weeks. */
export function sprintSummary(input: SprintInput): UserProgressSummary['sprint'] {
  const from = sprintWindowStart(input.today);
  const workdays = new Set<string>();
  for (let offset = 0; offset < SPRINT_WINDOW_DAYS; offset += 1) {
    const day = addDays(from, offset);
    if (day < input.onboardDate || WEEKEND_DAYS.includes(dayOfWeek(day)) || input.holidays.has(day)) continue;
    workdays.add(day);
  }
  // Only a workday counts: "submitted N of M days" must never read N > M. A day submitted on a weekend, a public
  // holiday or before onboarding is real work, but it is not one of the M days the figure is measured against.
  const submittedDays = new Set(input.submittedDates.filter((d) => workdays.has(d)));
  return {
    from,
    to: input.today,
    workdays: workdays.size,
    submittedDays: submittedDays.size,
    tasks: input.tasks.length,
    tasksDone: input.tasks.filter((t) => t.done).length,
    verified: input.tasks.filter((t) => t.verification === 'VERIFIED').length,
    awaiting: input.tasks.filter((t) => t.verification === 'PENDING').length,
  };
}

export const MAX_SUMMARY_USERS = 50;

/** The `ids` query of the user summaries: a comma-separated list of user IDs, at most 50, each a plain login ID. */
export function parseUserIds(raw: unknown): string[] | null {
  if (typeof raw !== 'string') return null;
  const ids = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0 || ids.length > MAX_SUMMARY_USERS) return null;
  return ids.every((id) => /^[A-Za-z0-9_-]{1,32}$/.test(id)) ? ids : null;
}
