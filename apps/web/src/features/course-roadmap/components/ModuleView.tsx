"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, Lock } from "lucide-react";
import { ErrorState, Loading } from "@/components/ui/ui";
import { fetchCourse } from "../api";
import type { CourseMode } from "../types";
import { useAsyncData } from "../useAsyncData";
import { normalizeVideos } from "../videos";
import { VideoCard } from "./VideoCard";

/**
 * One module of a course: its lessons in order, and the recommended videos under them.
 *
 * The same view is used by the PM and by a trainee; only `basePath` (where the links point) differs.
 */
export function ModuleView({
  courseId,
  moduleId,
  basePath,
  mode,
  lessonAction,
}: {
  courseId: string;
  moduleId: string;
  basePath: string;
  mode: CourseMode;
  /** Optional control shown on the right of each lesson row (the trainee's "Mark as done"). */
  lessonAction?: (lessonId: string) => ReactNode;
}) {
  // There is no module endpoint, so the course comes back and the module is picked out of it.
  const { data: course, loading, error, reload } = useAsyncData(
    () => fetchCourse(courseId),
    "Could not load the module.",
    courseId,
  );

  if (loading) return <Loading label="Loading the module…" />;
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />;
  if (!course) return null;

  const courseModule = course.modules.find((m) => m.id === moduleId);
  if (!courseModule) {
    return <ErrorState message="This module is not part of the course." />;
  }

  const lessons = [...courseModule.lessons].sort((a, b) => a.order - b.order);
  // A trainee may not open a module before finishing the previous one (the API refuses it as well).
  const locked = mode === "user" && courseModule.locked === true;
  const previous = [...course.modules].sort((a, b) => a.order - b.order).filter((m) => m.order < courseModule.order).pop();
  const videos = normalizeVideos(courseModule.videos);
  // The PM looks at the course as something they manage; a trainee at something they were given.
  const rootLabel = mode === "pm" ? "Courses" : "My courses";

  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted">
        <Link href={basePath} className="hover:text-ink">
          {rootLabel}
        </Link>
        <span aria-hidden className="mx-1.5">
          /
        </span>
        <Link href={`${basePath}/${course.id}`} className="hover:text-ink">
          {course.title}
        </Link>
        <span aria-hidden className="mx-1.5">
          /
        </span>
        <span className="text-ink">{courseModule.title}</span>
      </nav>

      <header className="mt-3 border-b border-line pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{courseModule.title}</h1>
        {courseModule.description && <p className="mt-2 max-w-3xl text-sm text-muted">{courseModule.description}</p>}
      </header>

      {locked ? (
        <p className="mt-6 flex items-center gap-2 rounded-xl border border-line bg-slate-50 p-4 text-sm text-ink" role="note">
          <Lock className="h-4 w-4 shrink-0" aria-hidden />
          {previous ? `Finish ${previous.title} to unlock this module.` : "Finish the previous module to unlock this one."}
        </p>
      ) : (
      <>
      <section className="mt-6" aria-labelledby="lessons-heading">
        <h2 id="lessons-heading" className="text-sm font-semibold text-ink">
          Lessons
        </h2>

        {lessons.length === 0 ? (
          <p className="mt-2 text-sm text-muted">This module has no lessons yet.</p>
        ) : (
          <ul className="mt-3 overflow-hidden rounded-xl border border-line bg-white divide-y divide-line">
            {lessons.map((lesson, index) => (
              <li key={lesson.id} className="flex items-center gap-2 pr-4 transition-colors hover:bg-slate-50">
                <Link
                  href={`${basePath}/${course.id}/lessons/${lesson.id}`}
                  className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
                >
                  <span
                    aria-hidden
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700"
                  >
                    {index + 1}
                  </span>
                  <span className="flex-1 text-sm text-ink">{lesson.title}</span>
                </Link>
                {lessonAction?.(lesson.id)}
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
              </li>
            ))}
          </ul>
        )}
      </section>

      {videos.length > 0 && (
        <section className="mt-8" aria-labelledby="videos-heading">
          <h2 id="videos-heading" className="text-sm font-semibold text-ink">
            Recommended videos
          </h2>
          <ul className="mt-3 grid gap-4 sm:grid-cols-2">
            {videos.map((video) => (
              <li key={video.videoId}>
                <VideoCard video={video} />
              </li>
            ))}
          </ul>
        </section>
      )}
      </>
      )}
    </div>
  );
}
