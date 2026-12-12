import type { DashboardFinalAssessmentStatus, FinalAssessmentPeriod } from '@bs23/contracts';

/** The columns the trainee-facing rules need. */
export type UserFacingRow = {
  period: string;
  courseId: string | null;
  status: string;
  reportConfirmedAt: Date | null;
  report: unknown;
};

/**
 * The one rule for what a trainee may see of a score. A course final shows its score only after a PM confirmed it (the agent's draft
 * is never shown); a weekly or monthly Progress Check shows none to the trainee (the PM reads its report).
 */
export function userScoreOf(row: Pick<UserFacingRow, 'courseId' | 'reportConfirmedAt' | 'report'>): number | null {
  if (row.courseId === null || row.reportConfirmedAt === null) return null;
  const score = (row.report as { score?: unknown } | null)?.score;
  return typeof score === 'number' ? score : null;
}

/** Where an assessment stands, in the words of the trainee pages. */
export function userStatusOf(row: UserFacingRow): DashboardFinalAssessmentStatus {
  if (row.status === 'SUBMITTED') {
    if (row.courseId === null) return 'SUBMITTED';
    return row.reportConfirmedAt === null ? 'WAITING_FOR_REVIEW' : 'RESULT_READY';
  }
  return row.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'ASSIGNED';
}

/** "Final assessment: <course>", "Weekly Progress Check" or "Monthly Progress Check". */
export function userTitleOf(row: { period: string; courseTitle: string | null }): string {
  if ((row.period as FinalAssessmentPeriod) === 'COURSE') return row.courseTitle ? `Final assessment: ${row.courseTitle}` : 'Final assessment';
  return row.period === 'WEEKLY' ? 'Weekly Progress Check' : 'Monthly Progress Check';
}
