import type { PmCourseFinalAssessment } from "@bs23/contracts";

/** What the PM's course page says about the course's final assessment. `href` is set when the PM has something to do. */
export function finalAssessmentStateText(state: PmCourseFinalAssessment): { text: string; tone: "gray" | "blue" | "green" | "red"; href?: string } {
  switch (state.state) {
    case "WRITING":
      return { text: "Being written by the AI agent", tone: "blue" };
    case "READY":
      return { text: `Ready: ${state.questionCount ?? 0} questions, ${state.durationMin ?? 0} minutes`, tone: "green" };
    case "FAILED":
      return { text: "Failed: retry on the AI tasks page", tone: "red", href: "/pm/ai-tasks" };
    default:
      return { text: "Not requested yet", tone: "gray" };
  }
}
