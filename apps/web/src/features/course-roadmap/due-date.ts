import type { CourseFinalAssessmentState } from "@bs23/contracts";
import { formatDate, todayISO } from "@/lib/utils";

/** The line a learner reads about the due date of an assignment. */
export type DueLabel = { text: string; overdue: boolean };

/** Handed in: the final assessment is SUBMITTED or REPORTED. Every other state (or none) is not finished. */
export function isFinished(state: CourseFinalAssessmentState | undefined): boolean {
  return state === "SUBMITTED" || state === "REPORTED";
}

/** A date as "YYYY-MM-DD" that is a real calendar day. */
function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const day = new Date(Date.UTC(y, m - 1, d));
  return day.getUTCFullYear() === y && day.getUTCMonth() === m - 1 && day.getUTCDate() === d;
}

/** "Due 22 Dec 2026", or null for no date or one that is not a real day. For the PM, who has no finished/overdue view of a trainee. */
export function dueText(dueDate: string | null | undefined): string | null {
  return dueDate && isCalendarDay(dueDate) ? `Due ${formatDate(dueDate)}` : null;
}

/**
 * "Due 22 Dec 2026", or "Overdue · was due 22 Dec 2026" when the day is before today and the course is not finished. Days are
 * compared as YYYY-MM-DD strings: the due day itself is not overdue. No date, or one that is not a real day: null, nothing is shown.
 */
export function dueLabel(dueDate: string | null | undefined, finalState: CourseFinalAssessmentState | undefined, today: string = todayISO()): DueLabel | null {
  if (!dueDate || !isCalendarDay(dueDate)) return null;
  const when = formatDate(dueDate);
  if (dueDate < today && !isFinished(finalState)) return { text: `Overdue · was due ${when}`, overdue: true };
  return { text: `Due ${when}`, overdue: false };
}
