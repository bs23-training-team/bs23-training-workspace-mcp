import { describe, expect, it } from "vitest";
import type { SuggestionsReason } from "@bs23/contracts";
import { SUGGESTIONS_FALLBACK, suggestionsSentence } from "@/features/assessment/suggestions-notice";

describe("suggestionsSentence", () => {
  it("says why nothing is suggested when every skill is at 80% or above", () => {
    expect(suggestionsSentence("NONE_NEEDED_ALL_SKILLS_AT_OR_ABOVE_80")).toBe("Every skill is at 80% or above, so no course is suggested.");
  });
  it("says it when the questions carried no topic", () => {
    expect(suggestionsSentence("NO_TOPIC_ON_QUESTIONS")).toContain("no skill topic");
  });
  it("says the suggestions are being prepared while the agent works", () => {
    expect(suggestionsSentence("WAITING_FOR_AGENT")).toContain("being prepared");
  });
  it("tells a PM to retry the task and a trainee to ask the PM", () => {
    expect(suggestionsSentence("WAITING_FOR_PM", true)).toContain("Retry the task on the AI tasks page");
    expect(suggestionsSentence("WAITING_FOR_PM")).toBe("Your course suggestions need your PM.");
  });
  it("needs no sentence when the courses are listed", () => {
    expect(suggestionsSentence("READY")).toBe("");
  });
  it("falls back to the old text for an answer without a reason", () => {
    expect(suggestionsSentence(undefined)).toBe(SUGGESTIONS_FALLBACK);
  });
  it("gives a different sentence for every reason", () => {
    const reasons: SuggestionsReason[] = ["NONE_NEEDED_ALL_SKILLS_AT_OR_ABOVE_80", "NO_TOPIC_ON_QUESTIONS", "WAITING_FOR_AGENT", "WAITING_FOR_PM"];
    expect(new Set(reasons.map(reason => suggestionsSentence(reason))).size).toBe(reasons.length);
  });
});
