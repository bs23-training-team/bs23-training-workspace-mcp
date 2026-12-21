"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Badge, Button, ErrorState, Loading } from "@/components/ui/ui";
import { fetchCourse } from "../api";
import type { CourseMode, CourseWithModules } from "../types";
import { useAsyncData } from "../useAsyncData";
import { RoadmapConnector } from "./RoadmapConnector";
import { finalAssessmentStep, unlockHint } from "../lock-hint";
import { RoadmapNode } from "./RoadmapNode";
import { RoadmapPill } from "./RoadmapPill";
import { RoadmapSpine } from "./RoadmapSpine";
import { CourseFinalAssessments } from "./CourseFinalAssessments";
import { DeleteCourseDialog } from "./DeleteCourseDialog";
import { dueLabel } from "../due-date";

/**
 * The roadmap of one course: the modules as steps on a spine, in order.
 *
 * The same view is used by the PM (/pm/courses/:id) and by a trainee (/trainee/roadmap/:id). Only
 * `basePath` (where the links point) and `mode` (which controls are allowed) differ.
 *
 * `headerExtra` is the PM's "assign to user" bar. It is rendered in the header, in the PM's place only.
 */
export function CourseRoadmapView({
  courseId,
  basePath,
  mode,
  headerExtra,
}: {
  courseId: string;
  basePath: string;
  mode: CourseMode;
  headerExtra?: React.ReactNode;
}) {
  const { data: course, loading, error, reload } = useAsyncData(
    () => fetchCourse(courseId),
    "Could not load the course.",
    courseId,
  );

  if (loading) return <Loading label="Loading the roadmap…" />;
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />;
  if (!course) return null;

  return <CourseRoadmapBody course={course} basePath={basePath} mode={mode} headerExtra={headerExtra} />;
}

/** The roadmap once the course has arrived. Split out so the PM route can add its own guard above it. */
function CourseRoadmapBody({
  course,
  basePath,
  mode,
  headerExtra,
}: {
  course: CourseWithModules;
  basePath: string;
  mode: CourseMode;
  headerExtra?: React.ReactNode;
}) {
  const modules = [...course.modules].sort((a, b) => a.order - b.order);
  // The PM looks at the course as something they manage; a trainee at something they were given.
  const backLabel = mode === "pm" ? "All courses" : "My courses";
  const finalStep = finalAssessmentStep(course.finalAssessment);
  const due = mode === "user" ? dueLabel(course.dueDate, course.finalAssessment?.state) : null;

  return (
    <div>
      <Link href={basePath} className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {backLabel}
      </Link>

      <header className="mt-3 border-b border-line pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{course.title}</h1>
        {course.description && <p className="mt-2 max-w-3xl text-sm text-muted">{course.description}</p>}

        {course.targetSkills.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {course.targetSkills.map((skill) => (
              <li key={skill}>
                <Badge tone="blue">{skill}</Badge>
              </li>
            ))}
          </ul>
        )}

        {due && (
          <p className={`mt-3 text-sm font-medium ${due.overdue ? "text-red-700" : "text-ink"}`}>{due.text}</p>
        )}

        {headerExtra}

        {mode === "pm" && <DeleteCourseControl courseId={course.id} title={course.title} />}

        <p className="mt-4 text-xs text-muted">Follow the steps from top to bottom. Click a step to open its lessons.</p>
      </header>

      {modules.length === 0 ? (
        <p className="mt-8 text-sm text-muted">
          {mode === "pm" ? "This course has no modules yet." : "There are no modules in this course yet."}
        </p>
      ) : (
        <div className="mt-8 pb-10">
          <RoadmapSpine>
            <RoadmapPill label="Start" tone="start" />

            {modules.map((courseModule, index) => {
              // Only a trainee's answer says which modules are locked; a PM's view is never locked.
              const locked = mode === "user" && courseModule.locked === true;
              return (
                <Fragment key={courseModule.id}>
                  {index > 0 && <RoadmapConnector />}
                  <RoadmapNode
                    number={index + 1}
                    title={courseModule.title}
                    lessonCount={courseModule.lessons.length}
                    description={courseModule.description}
                    href={`${basePath}/${course.id}/modules/${courseModule.id}`}
                    locked={locked}
                    lockedHint={locked ? unlockHint(modules[index - 1]?.title) : undefined}
                    side={index % 2 === 0 ? "left" : "right"}
                  />
                </Fragment>
              );
            })}

            {mode === "user" && (
              <>
                <RoadmapConnector />
                <RoadmapNode
                  number="★"
                  title="Final assessment"
                  locked={finalStep.locked}
                  lockedHint={finalStep.hint}
                  href={finalStep.href}
                  side={modules.length % 2 === 0 ? "left" : "right"}
                />
              </>
            )}

            <RoadmapConnector />
            <RoadmapPill label="Course complete" tone="complete" />
          </RoadmapSpine>
        </div>
      )}

      {mode === "pm" && <CourseFinalAssessments courseId={course.id} />}
    </div>
  );
}

/** The PM's Delete course button, with its dialog. */
function DeleteCourseControl({ courseId, title }: { courseId: string; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4">
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Delete course
      </Button>
      <DeleteCourseDialog courseId={courseId} title={title} open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
