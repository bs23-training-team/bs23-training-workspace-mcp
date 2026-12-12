import type { DashboardFinalAssessmentItem, DashboardFinalAssessmentStatus } from "@bs23/contracts";

const TEXT: Record<DashboardFinalAssessmentStatus, { text: string; tone: "gray" | "blue" | "amber" | "green" }> = {
  ASSIGNED: { text: "Ready to start", tone: "blue" },
  IN_PROGRESS: { text: "In progress", tone: "amber" },
  SUBMITTED: { text: "Handed in", tone: "gray" },
  WAITING_FOR_REVIEW: { text: "Submitted, waiting for the PM's review", tone: "amber" },
  RESULT_READY: { text: "Result ready", tone: "green" },
};

/** What the Assessments card says about one final assessment or Progress Check. A score shows only when the API sent one. */
export function finalAssessmentLine(item: Pick<DashboardFinalAssessmentItem, "status" | "score">): { text: string; tone: "gray" | "blue" | "amber" | "green" } {
  const line = TEXT[item.status];
  return item.status === "RESULT_READY" && item.score !== null ? { ...line, text: `Your score: ${item.score}%` } : line;
}

/** Where the card links to. */
export const MY_PROGRESS_CHECK_HREF = "/trainee/final-assessment";
