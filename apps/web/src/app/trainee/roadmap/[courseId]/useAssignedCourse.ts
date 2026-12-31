"use client";

import { useEffect, useState } from "react";
import { fetchMyAssignedCourseIds } from "@/features/course-roadmap";

/**
 * Is this course assigned to this person?
 *
 * The answer comes from the assignment backend (GET /courses/assigned/ids), which only ever
 * answers with the courses of the signed-in trainee. There is no user id to pass: the API knows
 * who is asking.
 *
 * This decides what the page shows ("Not assigned to you" instead of the roadmap, with no content flashed first). It is not the
 * access rule: the API enforces it too, and answers 404 to a trainee for a course, or a lesson of a course, that is not assigned.
 */
export function useAssignedCourse(courseId: string) {
  const [assigned, setAssigned] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const ids = await fetchMyAssignedCourseIds();
        if (cancelled) return;
        setAssigned(ids.includes(courseId));
      } catch {
        // The list cannot be read: treat the course as not assigned.
        if (cancelled) return;
        setAssigned(false);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    // The load is started in a microtask, so no state is set synchronously in the effect body.
    void Promise.resolve().then(() => load());
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  return { assigned, loading };
}
