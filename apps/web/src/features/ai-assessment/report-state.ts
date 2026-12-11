import type { ProgressCheckReportState } from "@bs23/contracts";

/** What the PM reads on a handed-in Progress Check whose report is not written yet. `link` points to the AI tasks page. */
export function reportStateNotice(state: ProgressCheckReportState): { tone: "blue" | "amber"; text: string; link: boolean } {
  switch (state) {
    case "WRITING":
      return { tone: "blue", text: "The report is being written by the AI agent.", link: true };
    case "WAITING_FOR_PM":
      return { tone: "amber", text: "The AI task failed or was cancelled. Retry it on the AI tasks page.", link: false };
    default:
      return { tone: "amber", text: "The answers are saved, but the report is not written yet.", link: false };
  }
}

/** The short text in the list instead of a score. */
export function reportStateShort(state: ProgressCheckReportState): string {
  return state === "WRITING" ? "Being written" : state === "WAITING_FOR_PM" ? "Needs a retry" : "Report not ready";
}
