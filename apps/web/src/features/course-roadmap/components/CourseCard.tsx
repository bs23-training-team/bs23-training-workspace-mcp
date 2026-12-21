"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/ui";
import { formatDate } from "@/lib/utils";
import type { Course, CourseMode, CourseWithModules } from "../types";
import { dueLabel } from "../due-date";
import { AssignCourseControl } from "./AssignCourseControl";

/** Why Assign is disabled on a course whose final assessment is not written yet. */
const ASSIGN_BLOCKED = "The final assessment is not written yet, so this course cannot be assigned.";

/**
 * One course in the grid on /pm/courses (and on /trainee/roadmap).
 *
 * `basePath` is the route the card links to: "/pm/courses" for the PM, "/trainee/roadmap" for a user.
 * The card itself is the same in both places; only the link differs.
 *
 * `assignable` adds the PM's "assign to user" control to the card. It is off for a trainee.
 *
 * `showApproval` shows the Approved / Awaiting approval badge. It is off by default: nothing in the app sets a course to approved, so
 * the badge would say "Awaiting approval" on every course.
 */
export function CourseCard({
  course,
  basePath,
  mode,
  assignable = false,
  showApproval = false,
  onAssigneeCountChange,
}: {
  /** A trainee's course (from `GET /courses/:id`) also carries `dueDate` and `finalAssessment`. */
  course: Course & Partial<Pick<CourseWithModules, "dueDate" | "finalAssessment">>;
  basePath: string;
  /** "user" shows the due date of the learner's assignment. The PM's card never does. */
  mode?: CourseMode;
  assignable?: boolean;
  showApproval?: boolean;
  /** Called when the PM assigns or unassigns a trainee, so the list can update the count. */
  onAssigneeCountChange?: (courseId: string, count: number) => void;
}) {
  const due = mode === "user" ? dueLabel(course.dueDate, course.finalAssessment?.state) : null;
  return (
    <div className="group flex flex-col rounded-xl border border-line bg-white p-5 transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-ink">
          <Link
            href={`${basePath}/${course.id}`}
            className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 group-hover:text-brand-700"
          >
            {course.title}
          </Link>
        </h2>
        {showApproval && (
          <Badge tone={course.isApproved ? "green" : "amber"}>{course.isApproved ? "Approved" : "Awaiting approval"}</Badge>
        )}
      </div>

      {course.description && <p className="mt-2 line-clamp-2 text-sm text-muted">{course.description}</p>}

      {course.targetSkills.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {course.targetSkills.slice(0, 5).map((skill) => (
            <li key={skill}>
              <Badge tone="blue">{skill}</Badge>
            </li>
          ))}
          {course.targetSkills.length > 5 && <li className="self-center text-xs text-muted">+{course.targetSkills.length - 5} more</li>}
        </ul>
      )}

      {due && (
        <p className={`mt-4 text-sm font-medium ${due.overdue ? "text-red-700" : "text-ink"}`}>{due.text}</p>
      )}
      <p className={`${due ? "mt-2" : "mt-4"} pt-3 border-t border-line text-xs text-muted`}>Created {formatDate(course.createdAt)}</p>

      {assignable && (
        <AssignCourseControl
          courseId={course.id}
          assigneeCount={course.assigneeCount ?? 0}
          onAssigneeCountChange={onAssigneeCountChange}
          disabledReason={course.finalAssessmentDurationMin === null ? ASSIGN_BLOCKED : undefined}
        />
      )}
    </div>
  );
}
