import { describe, expect, it } from "vitest";
import { assessmentTitle } from "@/features/ai-assessment/period-label";

describe("assessmentTitle", () => {
  it("names the course for a final assessment", () => {
    expect(assessmentTitle({ period: "COURSE", courseTitle: "Git for Beginners" })).toBe("Final assessment: Git for Beginners");
    expect(assessmentTitle({ period: "COURSE", courseTitle: null })).toBe("Final assessment");
  });

  it("keeps Weekly and Monthly for the PM's assessments", () => {
    expect(assessmentTitle({ period: "WEEKLY", courseTitle: null })).toBe("Weekly");
    expect(assessmentTitle({ period: "MONTHLY", courseTitle: null })).toBe("Monthly");
  });
});
