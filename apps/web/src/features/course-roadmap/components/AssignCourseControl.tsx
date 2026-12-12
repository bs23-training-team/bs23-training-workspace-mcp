"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button, Select } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "../errors";
import {
  assignCourseToUser,
  fetchCourseAssignees,
  unassignCourseFromUser,
  type CourseAssignee,
} from "../api";
import { useAssignableUsers } from "../useAssignableUsers";

/**
 * The PM's "assign to user" control for one course: pick a person, press Assign, and the
 * assignees appear as chips under it. Every chip has a small remove button.
 *
 * PM only. A trainee never sees this.
 *
 * Nothing is read before the panel is opened: the people of the directory are shared by the whole
 * page (one read for all the cards) and the assignees of this course are read when the panel
 * opens. The number in the header comes from the course list, so it is there right away.
 */
export function AssignCourseControl({
  courseId,
  assigneeCount,
  onAssigneeCountChange,
  disabledReason,
}: {
  courseId: string;
  /** The number of assignees the course list reported. */
  assigneeCount: number;
  /** Called when an assign or an unassign changes the number. */
  onAssigneeCountChange?: (courseId: string, count: number) => void;
  /** When set, Assign is disabled and this says why (for example: the final assessment is not written yet). */
  disabledReason?: string;
}) {
  const toast = useToast();

  const [assignees, setAssignees] = useState<CourseAssignee[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  // The people are only read when the panel is open, and only once for the whole page.
  const { people, loading: peopleLoading, error: peopleError, reload: reloadPeople } = useAssignableUsers(open);

  // The count the header shows: the count of the course list until the assignees of this course
  // are known, then the count of the assignees. The assign and unassign actions write the new
  // count into the list, so the header follows without the list being read again.
  const [loaded, setLoaded] = useState(false);
  const count = loaded ? assignees.length : assigneeCount;

  // The assignees of this course are read when the panel opens, and only then.
  useEffect(() => {
    if (!open) return;

    let cancelled = false;

    const load = async () => {
      try {
        const assigned = await fetchCourseAssignees(courseId);
        if (cancelled) return;
        setAssignees(assigned);
        setLoaded(true);
        onAssigneeCountChange?.(courseId, assigned.length);
      } catch (e) {
        if (cancelled) return;
        toast(errorMessage(e, "Could not load the assignees."), "error");
      }
    };

    // The load is started in a microtask, so no state is set synchronously in the effect body.
    void Promise.resolve().then(() => load());
    return () => {
      cancelled = true;
    };
  }, [open, courseId, onAssigneeCountChange, toast]);

  const assign = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await assignCourseToUser(courseId, selected);
      const assigned = await fetchCourseAssignees(courseId);
      setAssignees(assigned);
      setLoaded(true);
      onAssigneeCountChange?.(courseId, assigned.length);
      setSelected("");
      const person = people.find((p) => p.userId === selected);
      toast(`${person?.name ?? "The person"} is assigned to this course.`);
    } catch (e) {
      toast(errorMessage(e, "The course could not be assigned."), "error");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (userId: string) => {
    setBusy(true);
    try {
      await unassignCourseFromUser(courseId, userId);
      const assigned = await fetchCourseAssignees(courseId);
      setAssignees(assigned);
      setLoaded(true);
      onAssigneeCountChange?.(courseId, assigned.length);
      const person = assignees.find((a) => a.userId === userId);
      toast(`${person?.name ?? "The person"} is no longer assigned to this course.`, "info");
    } catch (e) {
      toast(errorMessage(e, "The assignment could not be removed."), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 border-t border-line pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-ink">Assign to user</p>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="text-xs font-medium text-brand-700 hover:underline"
        >
          {open ? "Hide" : count > 0 ? `Assigned (${count})` : "Assign"}
        </button>
      </div>

      {open && (
        <>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="min-w-[200px] flex-1">
              <Select
                id={`assign-to-${courseId}`}
                aria-label="Assign to user"
                value={selected}
                disabled={busy || peopleLoading}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="">Choose a person</option>
                {people.map((person) => (
                  <option key={person.userId} value={person.userId}>
                    {person.name} ({person.userId})
                  </option>
                ))}
              </Select>
            </div>
            <Button onClick={() => void assign()} disabled={!selected || busy || Boolean(disabledReason)} loading={busy}>
              Assign
            </Button>
          </div>

          {disabledReason && (
            <p className="mt-2 text-xs text-amber-800" role="note">
              {disabledReason}
            </p>
          )}

          {peopleLoading && people.length === 0 && (
            <p className="mt-2 text-xs text-muted">Loading the people…</p>
          )}

          {peopleError && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="text-xs text-red-700" role="alert">
                {peopleError}
              </p>
              <Button size="sm" variant="secondary" onClick={reloadPeople} loading={peopleLoading}>
                Try again
              </Button>
            </div>
          )}

          {assignees.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="Assigned users">
              {assignees.map((assignee) => {
                const label = `${assignee.name} (${assignee.userId})`;
                return (
                  <li
                    key={assignee.userId}
                    className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-white py-0.5 pl-2.5 pr-1 text-xs text-ink"
                  >
                    <span>{label}</span>
                    <button
                      type="button"
                      onClick={() => void remove(assignee.userId)}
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
          )}
        </>
      )}
    </div>
  );
}
