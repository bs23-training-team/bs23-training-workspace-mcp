import { describe, expect, it } from "vitest";
import { assessmentMinutesError } from "@/features/assessment/assessment-settings";

describe("assessmentMinutesError", () => {
  it.each(["1", "30", "180", "181", "240", "300", "600", "2147483647"])("accepts %s minutes", (text) => {
    expect(assessmentMinutesError(text)).toBe("");
  });
  it.each(["", "0", "-1", "1.5", "abc", "NaN", "2147483648", "1e3"])("rejects %j", (text) => {
    expect(assessmentMinutesError(text)).toBe("Time must be a whole number of minutes, 1 or more.");
  });
});
