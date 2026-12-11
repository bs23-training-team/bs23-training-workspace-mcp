import { describe, expect, it } from "vitest";
import { LESSON_QUIZ_POLL_MS, lessonQuizNotice } from "./lesson-quiz-notice";

describe("lessonQuizNotice", () => {
  it("says the quiz is being prepared and when the page checks again", () => {
    expect(lessonQuizNotice("PREPARING")).toBe("The quiz for this lesson is being prepared. This page checks every 30 seconds.");
    expect(LESSON_QUIZ_POLL_MS).toBe(30_000);
  });

  it("says the PM has been told when the task failed or was cancelled", () => {
    expect(lessonQuizNotice("WAITING_FOR_PM")).toBe("The quiz needs your PM. They have been told.");
  });
});
