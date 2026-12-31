import { describe, expect, it } from "vitest";
import type { AiAssessmentReport } from "@bs23/contracts";
import { confirmBody, initialMarks, markError, previewScore } from "@/features/ai-assessment/review-marks";

const item = (questionId: number, type: string, score: number) => ({ questionId, type, topic: "T", question: "Q", options: [], correctOption: null, answer: "a", score, comment: "c" });
const report = { score: 70, transcript: [item(1, "MCQ", 100), item(2, "THEORY", 50), item(3, "HANDS_ON", 60)] } as unknown as AiAssessmentReport;

describe("review marks", () => {
  it("lists only the theory and code questions", () => {
    expect(Object.keys(initialMarks(report))).toEqual(["2", "3"]);
  });
  it("accepts a whole number from 0 to 100 and nothing else", () => {
    const ok = (score: string) => markError({ score, comment: "" });
    expect([ok("0"), ok("100"), ok("55")]).toEqual([null, null, null]);
    for (const bad of ["-1", "101", "5.5", "", "abc"]) expect(ok(bad)).not.toBeNull();
    expect(markError({ score: "5", comment: "x".repeat(601) })).not.toBeNull();
  });
  it("builds the request only when every mark is valid", () => {
    const marks = initialMarks(report);
    expect(confirmBody(marks)?.marks).toEqual([
      { questionId: 2, score: 50, comment: "c" },
      { questionId: 3, score: 60, comment: "c" },
    ]);
    expect(confirmBody({ ...marks, 2: { score: "101", comment: "" } })).toBeNull();
  });
  it("previews the average with the edited marks", () => {
    expect(previewScore(report, { ...initialMarks(report), 2: { score: "90", comment: "c" } })).toBe(83);
  });
});
