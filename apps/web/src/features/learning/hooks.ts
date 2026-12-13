"use client";

// Reads for the learning screens, with the three states a screen shows: loading, error, data.
// After a change (see ./api), call `reload()` on every read the change touches.

import { useCallback, useEffect, useState } from "react";
import { errorText, getCourse, getLesson, getRoadmap, getTopic } from "./api";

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
