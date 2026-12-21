"use client";

import { useCallback, useEffect, useState } from "react";
import { EmptyState, ErrorState, PageHeader } from "@/components/ui/ui";
import { useMe } from "@/features/shell";
import {
  CourseCard,
  errorMessage,
  fetchCourse,
  fetchMyAssignedCourseIds,
  type Course,
  type CourseWithModules,
} from "@/features/course-roadmap";
import { ApiError } from "@/lib/api-client";

/**
 * The trainee's learning roadmap: the courses assigned to them.
 *
 * The assignment ids come from the assignment backend. The courses themselves come from the real
 * API, one call per course.
 */
export default function TraineeRoadmapPage() {
  const { user } = useMe();
  const userId = user.id;

  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Bumped on every load, so a retry starts a fresh run and a stale one cannot write its result.
  const [reloadToken, setReloadToken] = useState(0);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setError(null);
      setLoading(true);
      try {
        const ids = await fetchMyAssignedCourseIds();
        // One course may fail (deleted meanwhile); the others should still show.
        const results = await Promise.all(
          ids.map((id) =>
            fetchCourse(id).then(
              (course) => ({ ok: true as const, course }),
              (e: unknown) => ({ ok: false as const, id, error: e }),
            ),
          ),
        );
        if (cancelled) return;

        const loaded: CourseWithModules[] = [];
        // A course that is simply gone (404) is skipped; any other failure is a real problem.
        let firstFailure: unknown = null;
        for (const result of results) {
          if (result.ok) {
            loaded.push(result.course);
            continue;
          }
          if (result.error instanceof ApiError && result.error.status === 404) continue;
          if (firstFailure === null) firstFailure = result.error;
        }

        setCourses(loaded);
        // The error is only shown when nothing could be loaded: one failing course must not hide the others.
        if (loaded.length === 0 && firstFailure !== null) {
          setError(errorMessage(firstFailure, "Could not load your courses."));
        }
        setLoading(false);
      } catch (e) {
        if (cancelled) return;
        setError(errorMessage(e, "Could not load your courses."));
        setLoading(false);
      }
    };

    // The load is started in a microtask, so no state is set synchronously in the effect body.
    void Promise.resolve().then(() => load());
    return () => {
      cancelled = true;
    };
  }, [userId, reloadToken]);

  return (
    <div>
      <PageHeader
        title="Learning Roadmap"
        description="The courses assigned to you. Open one to see its roadmap: the modules to work through, in order."
      />

      {loading ? (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy>
          {Array.from({ length: 3 }).map((_, i) => (
            <li key={i} className="h-52 animate-pulse rounded-xl border border-line bg-white" />
          ))}
          <span className="sr-only">Loading your courses…</span>
        </ul>
      ) : error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : courses.length === 0 ? (
        <EmptyState
          title="No courses assigned yet"
          description="Courses appear here once your PM assigns them to you."
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {courses.map((course) => (
            <li key={course.id}>
              <CourseCard course={course} basePath="/trainee/roadmap" mode="user" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
