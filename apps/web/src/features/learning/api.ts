"use client";

// Real API client for the learning feature (E05). Types come from the contract; the routes are listed in
// apps/api/src/modules/learning/learning.controller.ts.
//
// - A read throws the shared client's ApiError (see ./hooks for the loading and error states).
// - A change returns a `Result`, so a screen shows the API's own message. The API checks every rule.
//
// The learner is never named in a request: the API takes it from the signed-in token, so the web sends no
// userId and no workspaceId.

import type { LessonCompletionResult, RoadmapCourse, RoadmapLesson, RoadmapTopic } from "@bs23/contracts";
import { ApiError, request } from "@/lib/api-client";
import { fail, ok, type Result } from "@/lib/mock/core";

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");

/** One assigned course of the learner. */
export function getCourse(courseId: string): Promise<RoadmapCourse> {
  return request<RoadmapCourse>(`/learning/roadmap/${encodeURIComponent(courseId)}`);
}

/** One topic of an assigned course. */
export function getTopic(courseId: string, moduleId: string): Promise<RoadmapTopic> {
  return request<RoadmapTopic>(
    `/learning/roadmap/${encodeURIComponent(courseId)}/topics/${encodeURIComponent(moduleId)}`,
  );
}

/** One lesson of an assigned course. */
export function getLesson(courseId: string, lessonId: string): Promise<RoadmapLesson & { moduleId: string }> {
  return request<RoadmapLesson & { moduleId: string }>(
    `/learning/roadmap/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}`,
  );
}

/**
 * Mark a lesson as done.
 *
 * `videoCompleted` is true when the learner watched the video to the end. The API keeps the first
 * completion time and never erases a video time that another request has already stored.
 */
export function completeLesson(
  lessonId: string,
  videoCompleted = false,
): Promise<Result<LessonCompletionResult>> {
  return request<LessonCompletionResult>(`/learning/lessons/${encodeURIComponent(lessonId)}/complete`, {
    method: "POST",
    body: { videoCompleted },
  })
    .then((data) => ok(data))
    .catch((e: unknown) => fail(errorText(e)));
}
