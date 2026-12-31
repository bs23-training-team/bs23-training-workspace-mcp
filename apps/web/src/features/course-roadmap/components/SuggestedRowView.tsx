import Link from "next/link";
import type { SuggestedCourse } from "@bs23/contracts";
import { Avatar, Badge, Button, Td, type Tone } from "@/components/ui/ui";
import { PRIORITY_LABEL, assignLabel, canDismiss, progressText, selectedCount, statusLabel, traineesLabel } from "../suggested-courses";

const STATUS_TONE: Record<string, Tone> = { Proposal: "gray", Writing: "amber", Ready: "green", "In catalog": "blue", Assigned: "purple" };
const PRIORITY_DOT: Record<SuggestedCourse["priority"], string> = { HIGH: "bg-red-500", MEDIUM: "bg-amber-500", LOW: "bg-emerald-500" };

export type SuggestedRowProps = {
  item: SuggestedCourse;
  expanded: boolean;
  selected: string[];
  dueDate: string;
  assigning: boolean;
  /** A generation for this title is already on its way. */
  starting: boolean;
  message?: string | null;
  error?: string | null;
  onGenerate: (title: string) => void;
  onToggle: (key: string) => void;
  onToggleTrainee: (key: string, userId: string) => void;
  onDueDate: (key: string, value: string) => void;
  onAssign: (item: SuggestedCourse) => void;
  onDismiss: (item: SuggestedCourse) => void;
};

/** One row of the table (and, for a READY course that is open, the panel under it). It holds no state: the section passes everything in. */
export function SuggestedRowView(props: SuggestedRowProps) {
  const { item, expanded, selected, dueDate, assigning, starting, message, error } = props;
  const label = statusLabel(item);
  const count = selectedCount(item, selected);
  const unassigned = item.trainees.filter((trainee) => !trainee.assigned).length;
  const courseHref = item.courseId ? `/pm/courses/${item.courseId}` : null;
  const showPanel = expanded && item.state === "READY" && item.canAssign;

  return (
    <>
      <tr>
        <Td>
          <div className="flex items-center gap-3">
            <div className="flex -space-x-2" aria-hidden>
              {item.trainees.slice(0, 3).map((trainee) => (
                <span key={trainee.userId} className="rounded-full ring-2 ring-white">
                  <Avatar name={trainee.name} size={28} />
                </span>
              ))}
            </div>
            <div>
              <p className="font-medium text-ink">{item.title}</p>
              <p className="text-xs text-muted">{traineesLabel(item)}</p>
            </div>
          </div>
        </Td>
        <Td>
          <span className="inline-flex items-center gap-2 text-sm text-ink">
            <span className={`h-2 w-2 rounded-full ${PRIORITY_DOT[item.priority]}`} aria-hidden />
            {PRIORITY_LABEL[item.priority]}
          </span>
        </Td>
        <Td>
          <Badge tone={STATUS_TONE[label] ?? "gray"}>{label}</Badge>
          {item.state === "READY" && !item.canAssign && (
            <p className="mt-1 max-w-48 text-xs text-muted">The final assessment is not written yet, so it cannot be assigned.</p>
          )}
        </Td>
        <Td>
          <div className="flex flex-wrap items-center gap-3">
            {item.state === "PROPOSAL" && (
              <Button size="sm" loading={starting} onClick={() => props.onGenerate(item.title)}>
                Generate
              </Button>
            )}
            {item.state === "WRITING" && <span className="text-sm text-muted">{progressText(item)}</span>}
            {item.state === "READY" && item.canAssign && (
              <Button size="sm" aria-expanded={expanded} onClick={() => props.onToggle(item.key)}>
                {assignLabel(expanded ? count : unassigned)}
              </Button>
            )}
            {canDismiss(item) && (
              <Button size="sm" variant="ghost" onClick={() => props.onDismiss(item)}>
                Dismiss
              </Button>
            )}
            {courseHref && (item.state === "READY" || item.state === "ASSIGNED") && (
              <Link href={courseHref} className="text-sm font-medium text-brand-700 hover:underline">
                Open course
              </Link>
            )}
          </div>
          {error && !showPanel && (
            <p className="mt-2 text-sm text-red-700" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="mt-2 text-sm text-emerald-700" role="status">
              {message}
            </p>
          )}
        </Td>
      </tr>
      {showPanel && (
        <tr>
          <Td colSpan={4} className="bg-slate-50">
            <p className="text-sm font-medium text-ink">Choose the trainees</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {item.trainees.map((trainee) => {
                const on = selected.includes(trainee.userId) && !trainee.assigned;
                return (
                  <li key={trainee.userId}>
                    <button
                      type="button"
                      aria-pressed={on}
                      disabled={trainee.assigned || assigning}
                      onClick={() => props.onToggleTrainee(item.key, trainee.userId)}
                      className={`rounded-full border px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-60 ${
                        on ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-ink"
                      }`}
                    >
                      {trainee.name}
                      {trainee.assigned ? " (assigned)" : ""}
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="text-sm text-ink">
                <span className="block text-xs text-muted">Due date (optional)</span>
                <input
                  type="date"
                  value={dueDate}
                  disabled={assigning}
                  onChange={(event) => props.onDueDate(item.key, event.target.value)}
                  className="mt-1 rounded-md border border-line bg-white px-2 py-1 text-sm"
                />
              </label>
              <Button size="sm" loading={assigning} disabled={count === 0} onClick={() => props.onAssign(item)}>
                {assignLabel(count)}
              </Button>
            </div>
            {error && (
              <p className="mt-2 text-sm text-red-700" role="alert">
                {error}
              </p>
            )}
          </Td>
        </tr>
      )}
    </>
  );
}
