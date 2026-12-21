import { X } from "lucide-react";
import type { CourseAssignee } from "../api";
import { dueText } from "../due-date";

/** The trainees a course is assigned to, as chips: name, id, the due date when there is one, and a remove button. */
export function AssigneeChips({ assignees, busy, onRemove }: { assignees: CourseAssignee[]; busy: boolean; onRemove: (userId: string) => void }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-2" aria-label="Assigned users">
      {assignees.map((assignee) => {
        const label = `${assignee.name} (${assignee.userId})`;
        const due = dueText(assignee.dueDate);
        return (
          <li
            key={assignee.userId}
            className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-white py-0.5 pl-2.5 pr-1 text-xs text-ink"
          >
            <span>{label}</span>
            {due && <span className="text-muted">· {due}</span>}
            <button
              type="button"
              onClick={() => onRemove(assignee.userId)}
              disabled={busy}
              aria-label={`Remove ${label}`}
              className="rounded-full p-0.5 text-muted hover:bg-slate-100 hover:text-red-600 disabled:cursor-not-allowed"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
