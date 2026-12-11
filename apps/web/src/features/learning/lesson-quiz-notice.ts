import type { LessonQuizState } from "@bs23/contracts";

/** The page asks again this often while the quiz is not ready (a Claude agent writes it through the MCP task queue). */
export const LESSON_QUIZ_POLL_MS = 30_000;

/** What the lesson page says while the quiz is not ready. */
export function lessonQuizNotice(state: Exclude<LessonQuizState, "READY">): string {
  return state === "WAITING_FOR_PM"
    ? "The quiz needs your PM. They have been told."
    : "The quiz for this lesson is being prepared. This page checks every 30 seconds.";
}
