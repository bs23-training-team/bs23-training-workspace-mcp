import type { SuggestionsReason } from "@bs23/contracts";

/** Kept for an answer from a server that does not send `suggestionsReason` yet. */
export const SUGGESTIONS_FALLBACK = "No course suggestions for the skills assessed in this attempt.";

/** One clear sentence for each reason the course suggestions are empty or not there yet. READY needs none: the courses are listed. */
export function suggestionsSentence(reason: SuggestionsReason | undefined, manager = false): string {
  switch (reason) {
    case "NONE_NEEDED_ALL_SKILLS_AT_OR_ABOVE_80":
      return "Every skill is at 80% or above, so no course is suggested.";
    case "NO_TOPIC_ON_QUESTIONS":
      return "The questions in this attempt had no skill topic, so no course could be suggested.";
    case "WAITING_FOR_AGENT":
      return "Course suggestions are being prepared. This page checks every 30 seconds.";
    case "WAITING_FOR_PM":
      return manager
        ? "The course suggestions need a PM. Retry the task on the AI tasks page."
        : "Your course suggestions need your PM.";
    case "READY":
      return "";
    default:
      return SUGGESTIONS_FALLBACK;
  }
}
