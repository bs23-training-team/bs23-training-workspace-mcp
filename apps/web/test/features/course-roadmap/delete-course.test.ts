import { describe, expect, it } from "vitest";
import { canDeleteCourse, impactSentence } from "@/features/course-roadmap/delete-course";

describe("impactSentence", () => {
  it("says the counts in words", () => {
    expect(impactSentence({ assignees: 4, traineesStarted: 2, finalAssessmentAttempts: 1 })).toBe(
      "4 trainees are assigned, 2 have started, 1 final assessment attempt.",
    );
  });
  it("uses the singular and says when nobody started", () => {
    expect(impactSentence({ assignees: 1, traineesStarted: 0, finalAssessmentAttempts: 0 })).toBe(
      "1 trainee is assigned, none have started, 0 final assessment attempts.",
    );
    expect(impactSentence({ assignees: 1, traineesStarted: 1, finalAssessmentAttempts: 2 })).toContain("1 has started");
  });
  it("has its own sentence for a course nobody uses", () => {
    expect(impactSentence({ assignees: 0, traineesStarted: 0, finalAssessmentAttempts: 0 })).toBe(
      "No trainee is assigned to this course and nobody has started it.",
    );
  });
});

describe("canDeleteCourse", () => {
  it("needs the title exactly, with its case and spaces", () => {
    expect(canDeleteCourse("React Basics", "React Basics")).toBe(true);
    expect(canDeleteCourse("React Basics", "react basics")).toBe(false);
    expect(canDeleteCourse("React Basics", "React Basics ")).toBe(false);
    expect(canDeleteCourse("React Basics", "")).toBe(false);
    expect(canDeleteCourse("", "")).toBe(false);
  });
});
