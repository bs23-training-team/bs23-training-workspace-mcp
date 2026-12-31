"use client";

import Link from "next/link";
import { Lock } from "lucide-react";

/**
 * One step on the roadmap spine. The whole box is a link to the module.
 *
 * Look: a soft yellow card with a hard dark border and a hard offset shadow, the way roadmap.sh draws
 * its steps. The number badge sits on the top-left corner so the study order is obvious.
 *
 * On a wide screen the step hangs off the spine and a short dashed branch joins the two; the steps
 * alternate left and right. On a narrow screen the spine moves to the left edge and the step fills the
 * space to its right, so there is no branch.
 */
export function RoadmapNode({
  number,
  title,
  lessonCount,
  description,
  href,
  locked = false,
  lockedHint,
  /** "left" = the step hangs to the left of the spine, "right" = to the right. */
  side,
}: {
  number: number | string;
  title: string;
  /** Shown under the title. Leave it out for a step that is not a module. */
  lessonCount?: number;
  description?: string | null;
  /** Where the step leads. A step without one, or a locked one, is not a link. */
  href?: string;
  /** The learner may not open this step yet. */
  locked?: boolean;
  /** Why it is locked, for example "Finish Basics to unlock". */
  lockedHint?: string;
  side: "left" | "right";
}) {
  return (
    // On a narrow screen the spine is at the left edge, so the step starts to the right of it.
    <li className="relative flex pl-6 md:block md:min-h-[76px] md:pl-0">
      {/* The step. On a wide screen it is placed off the spine; on a narrow one it fills the row. */}
      {(() => {
        const placement = side === "left" ? "md:absolute md:right-[calc(50%+3.5rem)] md:w-[320px] md:flex-none " : "md:absolute md:left-[calc(50%+3.5rem)] md:w-[320px] md:flex-none ";
        const base = "relative min-w-0 flex-1 rounded-lg border-2 border-slate-800 px-4 py-3 shadow-[3px_3px_0_0_#1e293b] ";
        const body = (
          <>
            {/* The numbered badge, half outside the corner that faces the spine, so the order reads along it.
                On a narrow screen the spine is at the left edge, so the badge always goes on the left corner. */}
            <span
              aria-hidden
              className={
                "absolute -top-3 -left-3 flex h-7 w-7 items-center justify-center rounded-full border-2 border-slate-800 bg-white text-xs font-bold text-slate-800 shadow-[2px_2px_0_0_#1e293b] " +
                (side === "left" ? "md:-right-3 md:left-auto " : "md:-left-3 md:right-auto ")
              }
            >
              {number}
            </span>
            <span className="block pr-2 pl-1 text-sm font-semibold text-slate-900">{title}</span>
            {lessonCount !== undefined && <span className="mt-0.5 block text-xs text-slate-600">{lessonCount} lessons</span>}
          </>
        );
        if (locked || !href) {
          return (
            <div
              aria-disabled
              title={lockedHint ?? description ?? undefined}
              className={base + "bg-slate-100 opacity-80 " + placement}
            >
              {body}
              {lockedHint && (
                <span className="mt-1 flex items-center gap-1 text-xs font-medium text-slate-700">
                  {locked && <Lock className="h-3 w-3" aria-hidden />}
                  {lockedHint}
                </span>
              )}
            </div>
          );
        }
        return (
          <Link
            href={href}
            title={description ?? undefined}
            aria-label={description ? `${title}. ${lessonCount ?? 0} lessons. ${description}` : `${title}. ${lessonCount ?? 0} lessons.`}
            className={
              base +
              "group bg-amber-100 transition-all hover:-translate-y-px hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500 " +
              placement
            }
          >
            {body}
          </Link>
        );
      })()}

      {/* The dashed branch from the spine to the step. It sits on the spine's side of the step and is as
          wide as the gap between the spine and the step, so the two meet. */}
      <span
        aria-hidden
        className={
          "hidden md:block md:absolute md:top-1/2 md:h-0 md:w-14 md:-translate-y-1/2 md:border-t-2 md:border-dashed md:border-slate-300 " +
          (side === "left" ? "md:left-1/2" : "md:right-1/2")
        }
      />
    </li>
  );
}
