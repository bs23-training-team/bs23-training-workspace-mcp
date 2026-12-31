import type { ProgressCheckReportState } from "@bs23/contracts";

/** What the PM reads on a handed-in Progress Check whose report is not written yet. `link` points to the AI tasks page. */
export function reportStateNotice(state: ProgressCheckReportState): { tone: "blue" | "amber"; text: string; link: boolean } {
  switch (state) {
    case "WRITING":
      return { tone: "blue", text: "The report is being written by the AI agent.", link: true };
    case "WAITING_FOR_REVIEW":
      return { tone: "blue", text: "The AI agent drafted the grades. Check them below, change any mark or comment, then confirm.", link: false };
    case "WAITING_FOR_PM":
      return { tone: "amber", text: "The AI task failed or was cancelled. Retry it on the AI tasks page.", link: false };
    default:
      return { tone: "amber", text: "The answers are saved, but the report is not written yet.", link: false };
  }
}

/** "Write the report again" is offered only when no agent is writing it: while it is being written the button would do nothing. */
export const canWriteReportAgain = (state: ProgressCheckReportState): boolean => state !== "WRITING";

/** The short text in the list instead of a score. */
export function reportStateShort(state: ProgressCheckReportState): string {
  return state === "WAITING_FOR_REVIEW" ? "Waiting for review" : state === "WRITING" ? "Being written" : state === "WAITING_FOR_PM" ? "Needs a retry" : "Report not ready";
}
