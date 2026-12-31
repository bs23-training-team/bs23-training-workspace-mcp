import { describe, expect, it } from "vitest";
import { finalAssessmentStateText } from "@/features/course-roadmap/final-assessment-state";

describe("finalAssessmentStateText", () => {
  it("says what the PM can read for each state", () => {
    expect(finalAssessmentStateText({ state: "WRITING", questionCount: null, durationMin: null }).text).toBe("Being written by the AI agent");
    expect(finalAssessmentStateText({ state: "READY", questionCount: 12, durationMin: 48 }).text).toBe("Ready: 12 questions, 48 minutes");
    expect(finalAssessmentStateText({ state: "FAILED", questionCount: null, durationMin: null })).toEqual({
      text: "Failed: retry on the AI tasks page",
      tone: "red",
      href: "/pm/ai-tasks",
    });
    expect(finalAssessmentStateText({ state: "NONE", questionCount: null, durationMin: null }).text).toBe("Not requested yet");
  });
});
