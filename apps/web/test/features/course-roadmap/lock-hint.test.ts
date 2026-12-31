import { describe, expect, it } from "vitest";
import { finalAssessmentStep, unlockHint } from "@/features/course-roadmap/lock-hint";

const view = (state: Parameters<typeof finalAssessmentStep>[0] extends infer V ? (V extends { state: infer S } ? S : never) : never, score: number | null = null) => ({
  state,
  assessmentId: state === "LOCKED" || state === "PREPARING" ? null : "FA1",
  score,
});

describe("lock hints", () => {
  it("names the module to finish", () => {
    expect(unlockHint("Getting started")).toBe("Finish Getting started to unlock");
    expect(unlockHint()).toBe("Finish the previous module to unlock");
  });
});

describe("finalAssessmentStep", () => {
  it("is locked until every lesson is done, and also without a state", () => {
    expect(finalAssessmentStep(view("LOCKED"))).toEqual({ locked: true, hint: "Finish all modules to unlock" });
    expect(finalAssessmentStep(undefined).locked).toBe(true);
  });

  it("says it is being prepared while the agent writes the questions, with no link", () => {
    expect(finalAssessmentStep(view("PREPARING"))).toEqual({ locked: false, hint: "Your final assessment is being prepared" });
  });

  it("links to the Progress Check page when it can be taken or continued", () => {
    expect(finalAssessmentStep(view("READY"))).toEqual({ locked: false, hint: "Take your final assessment", href: "/trainee/final-assessment" });
    expect(finalAssessmentStep(view("IN_PROGRESS")).href).toBe("/trainee/final-assessment");
  });

  it("waits for the report after hand-in, then shows the score", () => {
    expect(finalAssessmentStep(view("SUBMITTED"))).toEqual({ locked: false, hint: "Submitted, waiting for the PM's review" });
    expect(finalAssessmentStep(view("REPORTED", 72))).toEqual({ locked: false, hint: "Your score: 72%" });
  });
});
