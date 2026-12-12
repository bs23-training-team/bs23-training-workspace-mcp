import { describe, expect, it } from "vitest";
import { finalAssessmentHint, unlockHint } from "./lock-hint";

describe("lock hints", () => {
  it("names the module to finish", () => {
    expect(unlockHint("Getting started")).toBe("Finish Getting started to unlock");
    expect(unlockHint()).toBe("Finish the previous module to unlock");
  });

  it("locks the final assessment until every module is complete", () => {
    expect(finalAssessmentHint(false)).toBe("Finish all modules to unlock");
    expect(finalAssessmentHint(true)).toBe("Coming soon");
  });
});
