"use client";

// The API client for the lesson quiz of E05.
//
// ## The lesson quiz is not the topic quiz
//
// The topic quiz (see ./assignment-api) belongs to a module and is served by E05's in-memory
// gateway, which loses everything when the API restarts. The lesson quiz belongs to ONE lesson and
// is stored in PostgreSQL, so it survives a restart and it is graded for real.
//
// The two live under different paths, so they never answer the same request:
//
// - the topic quiz:  `/learning/quiz/...`
// - the lesson quiz: `/learning/lesson-quizzes/...`
//
// ## The shapes come from the contract
//
// The lesson quiz is in `@bs23/contracts` (packages/contracts/src/learning/quiz.ts), so the types
// are imported rather than written again here. The other shapes of this feature are not in the
// contract yet, which is why they live in ./assignment-api.
//
// A read throws the shared client's ApiError. A change returns a `Result`, like the other
// clients here, so the screen shows the API's own message.

import type {
  LessonQuizAttemptStarted,
  LessonQuizAttemptSubmitted,
  LessonQuizAttemptView,
  LessonQuizNotReady,
  LessonQuizResult,
} from "@bs23/contracts";

import { ApiError, request } from "@/lib/api-client";
import { fail, ok, type Result } from "@/lib/mock/core";

export const lessonQuizErrorText = (e: unknown) =>
  e instanceof ApiError ? e.message : "Something went wrong. Try again.";

// ---------- The learner reads ----------

/** The quiz of a lesson, with the learner's attempts of it. */
export function getLessonQuiz(lessonId: string): Promise<LessonQuizResult> {
  return request<LessonQuizResult>(`/learning/lesson-quizzes/${encodeURIComponent(lessonId)}`);
}

/** The status of one attempt of the learner, with its feedback once it is handed in. */
export function getLessonQuizAttempt(attemptId: string): Promise<LessonQuizAttemptView> {
  return request<LessonQuizAttemptView>(
    `/learning/lesson-quizzes/attempts/${encodeURIComponent(attemptId)}`,
  );
}

// ---------- The learner writes ----------

/**
 * Start an attempt of the quiz of a lesson.
 *
 * The API refuses a second attempt while one is still open, so the screen does not have to.
 */
export function startLessonQuizAttempt(lessonId: string): Promise<Result<LessonQuizAttemptStarted | LessonQuizNotReady>> {
  return request<LessonQuizAttemptStarted | LessonQuizNotReady>(
    `/learning/lesson-quizzes/${encodeURIComponent(lessonId)}/attempts`,
    { method: "POST" },
  )
    .then((data) => ok(data))
    .catch((e: unknown) => fail(lessonQuizErrorText(e)));
}

/**
 * Hand in the answers of an attempt.
 *
 * The API grades the attempt and answers with the result of every question, so the screen shows
 * the feedback without asking again.
 */
export function submitLessonQuizAttempt(
  attemptId: string,
  answers: { questionId: string; selectedOptionId: string | null }[],
): Promise<Result<LessonQuizAttemptSubmitted>> {
  return request<LessonQuizAttemptSubmitted>(
    `/learning/lesson-quizzes/attempts/${encodeURIComponent(attemptId)}/submit`,
    { method: "POST", body: { answers } },
  )
    .then((data) => ok(data))
    .catch((e: unknown) => fail(lessonQuizErrorText(e)));
}
