"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2, AlertTriangle, CheckCircle2, ClipboardCheck } from "lucide-react";
import type { SprintTaskCategory, SprintTaskView, TaskOwnerView } from "@bs23/contracts";
import {
  carryForward as carryForwardApi,
  createTask,
  deleteTask as deleteTaskApi,
  fetchBoard,
  fetchHistory,
  fetchMeeting,
  fetchSummary,
  fetchTaskOwners,
  submitSprint as submitSprintApi,
  updateTask,
} from "../api";
import { sprintErrorMessage, useSprintData } from "../hooks";
import { MeetingBanner } from "../components/meeting-banner";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, Loading, PageHeader, Select, StatCard, StatusBadge, Table, Tabs, Td, Textarea } from "@/components/ui/ui";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { addDays, formatDay, isWeekend, todayISO } from "@/lib/utils";

/**
 * The trainee's Daily Sprint (SRS 5.3).
 *
 * Everything on this screen comes from the API: the board (`GET /sprint/board`), the task owners
 * (`GET /sprint/task-owners`), the two-week summary (`GET /sprint/summary`), the history
 * (`GET /sprint/history`) and the meeting banner (`GET /sprint/meeting`).
 *
 * The rules live in the API (the cutoff, the on-time flag, the carry forward and the XP review).
 * The screen only asks and shows, and it shows the API's own message when a call fails.
 */

/** What the task dialog holds while it is open. */
type TaskDraft = {
  id: string | null;
  title: string;
  description: string;
  category: SprintTaskCategory;
  ownerId: string;
  plannedHours: number;
  actualHours: number;
  blocker: string;
};

const blankDraft = (): TaskDraft => ({
  id: null,
  title: "",
  description: "",
  category: "LND",
  ownerId: "",
  plannedHours: 1,
  actualHours: 0,
  blocker: "",
});

export default function DailySprintPage() {
  const toast = useToast();
  const today = todayISO();
  const [tab, setTab] = useState<"board" | "summary" | "history">("board");
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const [toDelete, setToDelete] = useState<SprintTaskView | null>(null);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [range, setRange] = useState({ from: addDays(today, -13), to: today });

  // The board of today. The API decides which tasks are on it.
  //
  // The unfinished tasks of the previous working day are carried forward first: that is a rule
  // of the API (FR-DS-03) and it is idempotent, so asking again changes nothing. Doing it here
  // means the board is read once and shown complete.
  const board = useSprintData(async () => {
    try {
      await carryForwardApi(today);
    } catch {
      // A refused carry forward must not hide the board: the tasks of today still show.
    }
    return fetchBoard(today);
  }, "Could not load your sprint board.", today);
  // The owners a task can be done for. Both kinds are needed: the category decides which list.
  const owners = useSprintData(() => Promise.all([fetchTaskOwners("LND"), fetchTaskOwners("SBU")]), "Could not load the task owners.");
  const meeting = useSprintData(() => fetchMeeting(), "Could not load the next meeting.");
  const summary = useSprintData(() => fetchSummary(), "Could not load the two-week summary.");
  const history = useSprintData(() => fetchHistory(), "Could not load your sprint history.");

  const tasks = board.data?.tasks ?? [];
  const ownersByKind: Record<SprintTaskCategory, TaskOwnerView[]> = {
    LND: owners.data?.[0] ?? [],
    SBU: owners.data?.[1] ?? [],
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setActionError("");
    try {
      // A category and an owner go together (DS-01.3): a task for oneself has neither.
      const forOther = draft.ownerId !== "";
      const payload = {
        title: draft.title.trim(),
        description: draft.description.trim(),
        date: today,
        plannedHours: draft.plannedHours,
        actualHours: draft.actualHours,
        blocker: draft.blocker.trim(),
        ...(forOther ? { category: draft.category, ownerId: draft.ownerId } : {}),
      };
      if (draft.id) await updateTask(draft.id, payload);
      else await createTask(payload);
      setDraft(null);
      await board.reload();
      await summary.reload();
      await history.reload();
    } catch (e) {
      setActionError(sprintErrorMessage(e, "Could not save the task."));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (task: SprintTaskView) => {
    setBusy(true);
    setActionError("");
    try {
      await updateTask(task.id, { done: !task.done, actualHours: !task.done && !task.actualHours ? task.plannedHours : task.actualHours });
      await board.reload();
      await summary.reload();
      await history.reload();
    } catch (e) {
      setActionError(sprintErrorMessage(e, "Could not update the task."));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!toDelete) return;
    setBusy(true);
    setActionError("");
    try {
      await deleteTaskApi(toDelete.id);
      setToDelete(null);
      await board.reload();
      await summary.reload();
      await history.reload();
    } catch (e) {
      setActionError(sprintErrorMessage(e, "Could not delete the task."));
      setToDelete(null);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setActionError("");
    try {
      const result = await submitSprintApi();
      setSubmitted(true);
      toast(
        result.onTime
          ? "Sprint submitted on time. The on-time XP is pending PM verification."
          : "Sprint recorded after the cutoff. Your streak is updated, but no on-time XP.",
        result.onTime ? "success" : "info",
      );
      await board.reload();
      await summary.reload();
      await history.reload();
    } catch (e) {
      setActionError(sprintErrorMessage(e, "Could not submit your sprint."));
    } finally {
      setBusy(false);
    }
  };

  // The days of the chosen range, the working ones only.
  const rangeOk = !!range.from && !!range.to && range.from <= range.to;
  const rangeDays = rangeOk
    ? Array.from({ length: Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86400000) + 1 }, (_, i) => addDays(range.from, i)).filter((d) => !isWeekend(d))
    : [];
  const summaryDays = summary.data?.days ?? [];
  const summaryInRange = summaryDays.filter((d) => d.date >= range.from && d.date <= range.to);
  const completedTasks = summaryInRange.reduce((sum, d) => sum + (d.taskCount.value ?? 0), 0);
  const submittedDays = summaryInRange.filter((d) => d.submitted).length;
  const lateDays = summaryInRange.filter((d) => d.submitted && !d.onTime).length;

  if (board.loading) return <Loading label="Loading your sprint…" />;
  if (board.error) return <ErrorState message={board.error} onRetry={() => void board.reload()} />;

  return (
    <div>
      <PageHeader
        title="Daily Sprint"
        description="Submit once per day. Incomplete tasks carry forward."
        actions={
          <>
            <Button variant="secondary" onClick={() => { setActionError(""); setDraft(blankDraft()); }}>
              <Plus className="h-4 w-4" /> Add task
            </Button>
            <Button onClick={() => void submit()} disabled={busy || submitted}>
              {submitted ? "Submitted" : "Submit today's sprint"}
            </Button>
          </>
        }
      />
      <MeetingBanner meeting={meeting.data?.meeting ?? null} />
      <Tabs label="Daily sprint views" value={tab} onChange={setTab} tabs={[{ id: "board", label: "Board" }, { id: "summary", label: "Two-week summary" }, { id: "history", label: "History" }]} />

      {tab === "board" && (
        <>
          {actionError && (
            <div className="mb-4">
              <Alert tone="red">{actionError}</Alert>
            </div>
          )}
          {submitted && (
            <div className="mb-4">
              <Alert tone="green">Today&apos;s sprint has been recorded.</Alert>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-3">
            <Card title="Today" description={`${tasks.filter((x) => x.done).length}/${tasks.length} done`}>
              {tasks.length === 0 ? (
                <p className="text-sm text-muted">No tasks for today.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {tasks.map((x) => (
                    <li key={x.id} className="flex items-start gap-3 py-3">
                      <input
                        type="checkbox"
                        checked={x.done}
                        disabled={busy}
                        onChange={() => void toggle(x)}
                        className="mt-1 h-4 w-4 accent-brand-600"
                        aria-label={`Mark ${x.title} done`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={x.done ? "text-muted line-through" : "font-medium"}>{x.title}</span>
                          {x.category && <Badge tone={x.category === "SBU" ? "purple" : "blue"}>{x.category === "SBU" ? "SBU" : "RND"}</Badge>}
                          {x.ownerName && <Badge>{x.ownerName}</Badge>}
                          {x.carriedFromId && <Badge tone="amber">Carried forward</Badge>}
                        </div>
                        {x.description && <p className="text-sm text-muted">{x.description}</p>}
                        <p className="text-xs text-muted">
                          planned {x.plannedHours}h · actual {x.actualHours}h
                        </p>
                        {x.blocker && (
                          <p className="mt-1 flex items-center gap-1 text-xs text-red-700">
                            <AlertTriangle className="h-3 w-3" /> {x.blocker}
                          </p>
                        )}
                      </div>
                      <Button size="sm" variant="ghost" aria-label={`Edit ${x.title}`} onClick={() => { setActionError(""); setDraft({ id: x.id, title: x.title, description: x.description, category: x.category ?? "LND", ownerId: x.ownerId ?? "", plannedHours: x.plannedHours, actualHours: x.actualHours, blocker: x.blocker }); }}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Delete ${x.title}`} onClick={() => setToDelete(x)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="This week" description="The hours you planned and logged this week">
              <p className="text-sm text-muted">
                {summaryDays
                  .filter((d) => d.date >= addDays(today, -6))
                  .reduce((sum, d) => sum + (d.actualHours.value ?? 0), 0)
                  .toFixed(1)
                  .replace(/\.0$/, "")}{" "}
                h actual of{" "}
                {summaryDays
                  .filter((d) => d.date >= addDays(today, -6))
                  .reduce((sum, d) => sum + (d.plannedHours.value ?? 0), 0)
                  .toFixed(1)
                  .replace(/\.0$/, "")}{" "}
                h planned in the last 7 days
              </p>
            </Card>

            <Card title="Blockers (last 7 days)">
              {tasks.filter((x) => x.blocker).length === 0 ? (
                <p className="text-sm text-muted">No blockers reported today.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {tasks
                    .filter((x) => x.blocker)
                    .map((b) => (
                      <li key={b.id}>
                        <span className="font-medium">{b.blocker}</span>
                        <span className="block text-xs text-muted">
                          {b.title} · {formatDay(b.date)}
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}

      {tab === "summary" && (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <Field label="From" htmlFor="sf">
              <Input id="sf" type="date" className="w-44" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ ...range, from: e.target.value })} />
            </Field>
            <Field label="To" htmlFor="st">
              <Input id="st" type="date" className="w-44" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
            </Field>
            <Button variant="secondary" onClick={() => setRange({ from: addDays(today, -13), to: today })}>
              Apply 14-day range
            </Button>
          </div>
          {!rangeOk ? (
            <Alert tone="amber">Choose a start date that is on or before the end date.</Alert>
          ) : summary.loading ? (
            <Loading label="Loading the summary…" />
          ) : summary.error ? (
            <ErrorState message={summary.error} onRetry={() => void summary.reload()} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <StatCard label="Completed candidate tasks" value={completedTasks} hint={`Across ${rangeDays.length} working days`} icon={<CheckCircle2 className="h-5 w-5" />} />
              <StatCard label="Sprint submissions" value={`${submittedDays} / ${rangeDays.length}`} hint={`${lateDays} submitted after the cutoff`} icon={<ClipboardCheck className="h-5 w-5" />} />
            </div>
          )}
        </>
      )}

      {tab === "history" && (
        <Card title="History" description="Your past sprint submissions and the tasks you completed each day.">
          {history.loading ? (
            <Loading label="Loading the history…" />
          ) : history.error ? (
            <ErrorState message={history.error} onRetry={() => void history.reload()} />
          ) : !history.data || history.data.data.length === 0 ? (
            <EmptyState title="No submissions yet" description="Submitted sprints appear here." />
          ) : (
            <Table head={["Date", "Submitted", "Status", "Tasks completed", "Hours logged"]}>
              {history.data.data.map((s) => (
                <tr key={s.date}>
                  <Td>{formatDay(s.date)}</Td>
                  <Td>{s.submitted ? "Yes" : "No"}</Td>
                  <Td>
                    <StatusBadge status={s.onTime ? "On time" : s.submitted ? "Late" : "Not submitted"} />
                  </Td>
                  <Td>{s.taskCount.value ?? "—"}</Td>
                  <Td>{s.actualHours.value === null ? "—" : `${s.actualHours.value}h`}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      <Dialog
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Edit task" : "Add sprint task"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={busy}>
              Save task
            </Button>
          </>
        }
      >
        {draft && (
          <>
            {actionError && (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {actionError}
              </p>
            )}
            <Field label="Title" htmlFor="tt" required>
              <Input id="tt" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            </Field>
            <Field label="Description" htmlFor="td">
              <Textarea id="td" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Category" htmlFor="tc">
                <Select id="tc" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as SprintTaskCategory, ownerId: "" })}>
                  <option value="LND">RND</option>
                  <option value="SBU">SBU</option>
                </Select>
              </Field>
              <Field label={draft.category === "SBU" ? "Which SBU?" : "Which RND?"} htmlFor="to" hint="Choose who this task was done for. Leave empty for your own work.">
                <Select id="to" value={draft.ownerId} onChange={(e) => setDraft({ ...draft, ownerId: e.target.value })}>
                  <option value="">For myself</option>
                  {ownersByKind[draft.category].map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Planned hours" htmlFor="tph">
                <Input id="tph" type="number" min={0} step={0.5} value={draft.plannedHours} onChange={(e) => setDraft({ ...draft, plannedHours: Number(e.target.value) })} />
              </Field>
              <Field label="Actual hours" htmlFor="tah">
                <Input id="tah" type="number" min={0} step={0.5} value={draft.actualHours} onChange={(e) => setDraft({ ...draft, actualHours: Number(e.target.value) })} />
              </Field>
            </div>
            <Field label="Blocker" htmlFor="tb" hint="Leave empty if nothing blocks you">
              <Input id="tb" value={draft.blocker} onChange={(e) => setDraft({ ...draft, blocker: e.target.value })} />
            </Field>
          </>
        )}
      </Dialog>
      <ConfirmDialog
        open={!!toDelete}
        danger
        title="Delete task?"
        message={toDelete ? `Delete "${toDelete.title}" from today's sprint? This cannot be undone.` : ""}
        confirmLabel="Delete task"
        onConfirm={() => void remove()}
        onClose={() => setToDelete(null)}
      />
    </div>
  );
}
