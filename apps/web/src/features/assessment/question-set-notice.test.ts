import { describe, expect, it } from "vitest";
import { questionSetNotice } from "./question-set-notice";

describe("questionSetNotice", () => {
  it("says the questions are being prepared and the page checks every 30 seconds", () => {
    expect(questionSetNotice(false)).toBe("Your questions are being prepared. This page checks again every 30 seconds.");
  });
  it("tells the trainee the PM has been told when the task is waiting for the PM", () => {
    expect(questionSetNotice(true)).toBe("Question preparation needs your PM. They have been told.");
  });
});
