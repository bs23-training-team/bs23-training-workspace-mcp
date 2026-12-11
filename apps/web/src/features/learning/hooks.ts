"use client";

// Reads for the learning screens, with the three states a screen shows: loading, error, data.
// After a change (see ./api), call `reload()` on every read the change touches.

import { useCallback, useEffect, useState } from "react";
import type { LessonQuizResult } from "@bs23/contracts";
import { errorText, getCourse, getLesson, getRoadmap, getTopic } from "./api";
import {
  getAssignmentProgress,
  getAssignments,
  getMyAssignment,
  getMyAssignments,
  getTopicQuiz,
  type AssignmentProgress,
  type PmAssignment,
  type TopicQuiz,
} from "./assignment-api";
import { getLessonQuiz } from "./lesson-quiz-api";

export type Loaded<T> = {
  /** The last answer. It stays while a reload is running, and when a reload fails. */
  data: T | undefined;
  /** The API's message when the latest read failed. */
  error: string | null;
  loading: boolean;
  reload: () => void;
};

/** `read` must be the same function on every render (a function declared outside the component). */
function useRead<T>(read: () => Promise<T>, enabled = true): Loaded<T> {
  const [version, setVersion] = useState(0);
  const [answer, setAnswer] = useState<{ version: number; data?: T; error: string | null }>({ version: -1, error: null });

  useEffect(() => {
    // A read that is switched off must not reach the API at all: the screen behind a flag that is
    // off must not ask for data it is not allowed to show.
    if (!enabled) {
      return;
    }
    let outdated = false; // a newer read, or leaving the page, wins over this answer
    read().then(
      (data) => {
        if (!outdated) setAnswer({ version, data, error: null });
      },
      (e: unknown) => {
        if (!outdated) setAnswer((last) => ({ version, data: last.data, error: errorText(e) }));
      },
    );
    return () => {
      outdated = true;
    };
  }, [read, version, enabled]);

  // Next.js keeps a visited page with its state and shows it again, perhaps to another account: forget the answer
  // when the page is left.
  useEffect(() => () => setAnswer({ version: -1, error: null }), []);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const loading = enabled && answer.version !== version;
  return { data: answer.data, error: loading ? null : answer.error, loading, reload };
}

// ---------- The learner's own roadmap ----------

export const useRoadmap = () => useRead(getRoadmap);

/**
 * One course. The id comes from the route, so the read is built once per course.
 *
 * The read is kept in a `useCallback`, because `useRead` reads it in the dependency list of its
 * effect: a new function on every render would restart that effect on every render, and the
 * request it starts would set the state that renders again.
 */
export function useCourse(courseId: string) {
  const read = useCallback(() => getCourse(courseId), [courseId]);
  return useRead(read);
}

/** One topic of a course. */
export function useTopic(courseId: string, moduleId: string) {
  const read = useCallback(() => getTopic(courseId, moduleId), [courseId, moduleId]);
  return useRead(read);
}

/** One lesson of a course. */
export function useLesson(courseId: string, lessonId: string) {
  const read = useCallback(() => getLesson(courseId, lessonId), [courseId, lessonId]);
  return useRead(read);
}

// ---------- The assignment and quiz screens ----------

/** Every assignment the learner may answer. */
export const useMyAssignments = (enabled = true) => useRead(getMyAssignments, enabled);

/**
 * One assignment the learner may answer.
 *
 * The read is kept in a `useCallback`, for the same reason as in {@link useCourse}: a new function
 * on every render would restart `useRead`'s effect on every render.
 */
export function useMyAssignment(assignmentId: string, enabled = true) {
  const read = useCallback(() => getMyAssignment(assignmentId), [assignmentId]);
  return useRead(read, enabled);
}

/** The progress of the learner over every assignment. */
export const useAssignmentProgress = (enabled = true) =>
  useRead<AssignmentProgress>(getAssignmentProgress, enabled);

/** Every assignment of the workspace, as the PM reads it. */
export const usePmAssignments = (enabled = true) => useRead<PmAssignment[]>(getAssignments, enabled);

/**
 * The quiz of a topic, with the learner's attempts of it.
 *
 * The read is kept in a `useCallback`, for the same reason as in {@link useCourse}: a new function
 * on every render would restart `useRead`'s effect on every render, and the request it starts
 * would set the state that renders again.
 */
export function useTopicQuiz(moduleId: string, enabled = true) {
  const read = useCallback(() => getTopicQuiz(moduleId), [moduleId]);
  return useRead<TopicQuiz>(read, enabled);
}

/**
 * The quiz of one lesson, with the learner's attempts of it.
 *
 * The lesson quiz is stored in PostgreSQL, so it is not behind a flag: a Claude agent writes it through the MCP task queue, so
 * while the lesson has none yet the read answers with a state (`PREPARING` or `WAITING_FOR_PM`) and no quiz.
 *
 * The read is kept in a `useCallback`, for the same reason as in {@link useCourse}: a new function
 * on every render would restart `useRead`'s effect on every render, and the request it starts
 * would set the state that renders again.
 */
export function useLessonQuiz(lessonId: string, enabled = true) {
  const read = useCallback(() => getLessonQuiz(lessonId), [lessonId]);
  return useRead<LessonQuizResult>(read, enabled);
}
