import type { FinalAssessmentPeriod } from "@bs23/contracts";

/** What a Progress Check is called on every page: the course final assessment carries the course title. */
export function assessmentTitle(item: { period: FinalAssessmentPeriod; courseTitle: string | null }): string {
  if (item.period === "COURSE") return item.courseTitle ? `Final assessment: ${item.courseTitle}` : "Final assessment";
  return item.period === "WEEKLY" ? "Weekly" : "Monthly";
}
