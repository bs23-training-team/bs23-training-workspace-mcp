import type { UserProgressSummary } from "@bs23/contracts";
import { Td } from "@/components/ui/ui";

/** What the three progress cells of a row show: the figures, still loading, or not available. */
export type ProgressCellState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; summary: UserProgressSummary };

export const PROGRESS_HEAD = ["Course progress", "Attendance (this month)", "Sprint (last 2 weeks)"];

const sub = "block text-xs text-muted";

/** The three columns after Tenure: course progress, attendance this month, and the sprint of the last two weeks. */
export function UserProgressCells({ state }: { state: ProgressCellState }) {
  if (state.kind !== "ready") {
    const text = state.kind === "loading" ? "…" : "—";
    return (
      <>
        {PROGRESS_HEAD.map((label) => (
          <Td key={label} className="text-muted" aria-label={`${label}: ${state.kind === "loading" ? "loading" : "not available"}`}>
            {text}
          </Td>
        ))}
      </>
    );
  }
  const { courses, attendance, sprint } = state.summary;
  return (
    <>
      <Td className="min-w-40">
        {courses.total === 0 ? (
          <span className="text-muted">No course assigned</span>
        ) : (
          <>
            <span className="flex items-center gap-2">
              <span
                role="progressbar"
                aria-label="Overall course progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={courses.overallPct}
                className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100"
              >
                <span className="block h-full bg-brand-600" style={{ width: `${courses.overallPct}%` }} />
              </span>
              <span className="font-medium">{courses.overallPct}%</span>
            </span>
            <span className={sub}>
              {courses.completed} of {courses.total} {courses.total === 1 ? "course" : "courses"} done
            </span>
          </>
        )}
      </Td>
      <Td className="min-w-36">
        {attendance.rate === null ? (
          <span className="text-muted">No data yet</span>
        ) : (
          <span className="font-medium">{attendance.rate}%</span>
        )}
        <span className={sub}>
          {attendance.attended} attended · {attendance.absent} absent
          {attendance.leave > 0 ? ` · ${attendance.leave} on leave` : ""}
        </span>
      </Td>
      <Td className="min-w-48 text-xs leading-5">
        <span className="block">
          Submitted {sprint.submittedDays} of {sprint.workdays} days
        </span>
        <span className="block">
          Tasks {sprint.tasksDone} of {sprint.tasks} done
        </span>
      </Td>
    </>
  );
}
