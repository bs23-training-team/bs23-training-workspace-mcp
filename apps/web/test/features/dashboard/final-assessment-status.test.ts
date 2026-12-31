import { describe, expect, it } from "vitest";
import { finalAssessmentLine } from "@/features/dashboard/final-assessment-status";

describe("finalAssessmentLine", () => {
  it("says waiting for the PM's review, with no score, until the PM confirms", () => {
    expect(finalAssessmentLine({ status: "WAITING_FOR_REVIEW", score: null }).text).toBe("Submitted, waiting for the PM's review");
  });
  it("shows the score of a confirmed result", () => {
    expect(finalAssessmentLine({ status: "RESULT_READY", score: 73 })).toEqual({ text: "Your score: 73%", tone: "green" });
  });
  it("never invents a score", () => {
    expect(finalAssessmentLine({ status: "SUBMITTED", score: null }).text).toBe("Handed in");
    expect(finalAssessmentLine({ status: "RESULT_READY", score: null }).text).toBe("Result ready");
  });
});
