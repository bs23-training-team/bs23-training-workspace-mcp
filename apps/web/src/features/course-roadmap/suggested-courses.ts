import type { SuggestedCourse, SuggestedCoursePriority } from "@bs23/contracts";

/** What the section says when there is nothing to show. */
export const SUGGESTED_EMPTY = "No suggested courses yet. They appear after trainees submit their assessment.";

/** What the status pill says. A READY course without its final assessment is only "In catalog": it cannot be assigned yet. */
export function statusLabel(item: Pick<SuggestedCourse, "state" | "canAssign">): string {
  if (item.state === "PROPOSAL") return "Proposal";
  if (item.state === "WRITING") return "Writing";
  if (item.state === "ASSIGNED") return "Assigned";
  return item.canAssign ? "Ready" : "In catalog";
}

export const PRIORITY_LABEL: Record<SuggestedCoursePriority, string> = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" };

/** "12 of 20 lessons"; before the outline exists the total is 0, so it says the course is starting. */
export function progressText(item: Pick<SuggestedCourse, "progress">): string {
  const progress = item.progress;
  if (!progress || progress.lessonsTotal === 0) return "Starting";
  return `${progress.lessonsReady} of ${progress.lessonsTotal} lessons`;
}

/** The trainees that can still be chosen: the ones who do not have the course yet. */
function selectableIds(item: Pick<SuggestedCourse, "trainees">): string[] {
  return item.trainees.filter((trainee) => !trainee.assigned).map((trainee) => trainee.userId);
}

/** Opening the panel ticks every trainee who is not assigned yet. */
export function defaultSelection(item: Pick<SuggestedCourse, "trainees">): string[] {
  return selectableIds(item);
}

/** Ticks or unticks one trainee. An assigned trainee is never part of the selection. */
export function toggleSelection(item: Pick<SuggestedCourse, "trainees">, selected: string[], userId: string): string[] {
  if (!selectableIds(item).includes(userId)) return selected;
  return selected.includes(userId) ? selected.filter((id) => id !== userId) : [...selected, userId];
}

/** The count that the chips, the row button and the panel button show. */
export function selectedCount(item: Pick<SuggestedCourse, "trainees">, selected: string[]): number {
  const choosable = new Set(selectableIds(item));
  return selected.filter((id) => choosable.has(id)).length;
}

export function assignLabel(count: number): string {
  return `Assign to ${count} ${count === 1 ? "trainee" : "trainees"}`;
}

export function traineesLabel(item: Pick<SuggestedCourse, "trainees" | "skill">): string {
  const count = item.trainees.length;
  return `${count} ${count === 1 ? "trainee" : "trainees"} · ${item.skill}`;
}

/** "Assigned 2, already had it 1": the inline message after an assign. */
export function assignedMessage(result: { assigned: number; skipped: number }): string {
  const parts = [`Assigned to ${result.assigned} ${result.assigned === 1 ? "trainee" : "trainees"}`];
  if (result.skipped > 0) parts.push(`${result.skipped} already had it`);
  return `${parts.join(", ")}.`;
}

/** The due date is sent only when the PM filled it in. */
export function assignBody(courseId: string, userIds: string[], dueDate: string) {
  return dueDate ? { courseId, userIds, dueDate } : { courseId, userIds };
}

/** The item as it looks after these trainees were assigned. */
export function markAssigned(item: SuggestedCourse, userIds: string[]): SuggestedCourse {
  const done = new Set(userIds);
  const trainees = item.trainees.map((trainee) => (done.has(trainee.userId) ? { ...trainee, assigned: true } : trainee));
  return { ...item, trainees, state: trainees.every((trainee) => trainee.assigned) ? "ASSIGNED" : item.state };
}

/**
 * The API lists only suggestions that are still SUGGESTED, so a row disappears on reload once all its trainees are assigned.
 * The page keeps the rows the PM just assigned (`kept`), so the Assigned state stays visible until the page is left.
 */
export function mergeKept(fetched: SuggestedCourse[], kept: Record<string, string[]>, previous: SuggestedCourse[]): SuggestedCourse[] {
  const merged = fetched.map((item) => (kept[item.key] ? markAssigned(item, kept[item.key]!) : item));
  const have = new Set(merged.map((item) => item.key));
  const missing = previous.filter((item) => !have.has(item.key) && kept[item.key]).map((item) => markAssigned(item, kept[item.key]!));
  return [...merged, ...missing];
}

/** A card can be dismissed before it is assigned: as a proposal, or once its course is ready. Not while it is being written. */
export function canDismiss(item: SuggestedCourse): boolean {
  return item.state === "PROPOSAL" || item.state === "READY";
}

/** The sentence of the confirm before a dismiss. */
export function dismissQuestion(item: SuggestedCourse): string {
  const who = item.trainees.length === 1 ? "1 trainee" : `${item.trainees.length} trainees`;
  return `Dismiss "${item.title}"? It leaves this board for ${who}. Their own suggestions are not deleted, and a course that already exists stays.`;
}
