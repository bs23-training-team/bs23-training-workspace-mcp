import { ApiError } from "@/lib/api-client";
/** The page asks again this often while an AI course is being written (a Claude agent writes it through the MCP task queue). */
export const COURSE_POLL_MS = 15_000;

export type DraftStatus = "OUTLINING" | "WRITING" | "ASSEMBLING" | "WRITING_ASSESSMENT" | "DONE";

/** GET /courses/drafts/:id - how far an AI course is. */
export type CourseDraftState = {
  draftId: string;
  status: DraftStatus;
  lessonsReady: number;
  lessonsTotal: number;
  /** Set once the status is DONE. */
  courseId: string | null;
  /** An AI task of the draft failed or was cancelled: a PM has to retry it. */
  waitingForPm: boolean;
  /** The final assessment task failed or was cancelled: retry it on the AI tasks page. */
  assessmentFailed: boolean;
  /** A task of the draft has shown no sign of an agent for more than 10 minutes (queued and unclaimed, or claimed and silent). Absent in older answers. */
  waitingLong?: boolean;
};

/** POST /courses/generate answers a draft to follow, or the course itself when one with the title already exists. */
export type DraftStart = { draftId: string; status: DraftStatus };

export function isDraftStart(response: unknown): response is DraftStart {
  return typeof response === "object" && response !== null && "draftId" in response;
}

/** What the page says while the course is being written: lessons first, then the final assessment. A course is ready only with both. */
export function draftNotice(state: Pick<CourseDraftState, "lessonsReady" | "lessonsTotal" | "waitingForPm"> & Partial<Pick<CourseDraftState, "status" | "assessmentFailed">>): string {
  if (state.assessmentFailed) return "The final assessment failed. Retry it on the AI tasks page.";
  if (state.waitingForPm) return "An AI task failed or was cancelled. Retry it on the AI tasks page.";
  // No lesson exists before the outline is written, so there is no count to show yet.
  if (state.status === "OUTLINING") return "Waiting for the agent to write the outline. This page checks every 15 seconds.";
  if (state.status === "ASSEMBLING") return "The lessons are ready. The course is being built. This page checks every 15 seconds.";
  if (state.status === "WRITING_ASSESSMENT") {
    return "The lessons are ready. The AI agent is now writing the final assessment. This page checks every 15 seconds.";
  }
  return `The course is being written by the AI agent: ${state.lessonsReady} of ${state.lessonsTotal} lessons ready. This page checks every 15 seconds.`;
}

/** The stage of an AI course, as a short badge: writing the outline / writing lessons / building the course / writing the final assessment. */
export function draftStage(status: DraftStatus | undefined): string {
  if (status === "OUTLINING") return "Writing the outline";
  if (status === "ASSEMBLING") return "Building the course";
  return status === "WRITING_ASSESSMENT" ? "Writing the final assessment" : "Writing lessons";
}

/** One item of GET /courses/drafts: a draft that is not DONE yet. */
export type CourseDraftListItem = {
  draftId: string;
  title: string;
  status: Exclude<DraftStatus, "DONE">;
  createdAt: string;
  lessonsReady: number;
  lessonsTotal: number;
  /** Same meaning as in the state of one draft. Absent in older answers. */
  waitingLong?: boolean;
};

/** A draft the page follows: its title and the last answer about how far it is (null until the first one). */
export type RunningDraft = { draftId: string; title: string; progress: CourseDraftState | null };

/** The page's list of running drafts, from GET /courses/drafts (newest first). It has no answer about failed tasks yet: the first poll adds it. */
export function runningFromList(items: CourseDraftListItem[]): RunningDraft[] {
  return items.map((item) => ({
    draftId: item.draftId,
    title: item.title,
    progress: {
      draftId: item.draftId,
      status: item.status,
      lessonsReady: item.lessonsReady,
      lessonsTotal: item.lessonsTotal,
      courseId: null,
      waitingForPm: false,
      assessmentFailed: false,
      ...(item.waitingLong === undefined ? {} : { waitingLong: item.waitingLong }),
    },
  }));
}

/** Adds a draft in front. A draft already in the list (the API answers the same id for the same title) is kept once, as it was. */
export function addRunningDraft(list: RunningDraft[], draft: RunningDraft): RunningDraft[] {
  return list.some((d) => d.draftId === draft.draftId) ? list : [draft, ...list];
}

/** Keeps the drafts of the list, and adds the ones only the server knows, without losing a card the page already follows. */
export function mergeRunningDrafts(current: RunningDraft[], fromServer: RunningDraft[]): RunningDraft[] {
  const known = new Set(current.map((d) => d.draftId));
  return [...current, ...fromServer.filter((d) => !known.has(d.draftId))];
}

/** Stores the last answer about a draft. Other drafts and an unknown id are left as they are. */
export function updateRunningProgress(list: RunningDraft[], draftId: string, progress: CourseDraftState): RunningDraft[] {
  return list.map((d) => (d.draftId === draftId ? { ...d, progress } : d));
}

/** GET /courses/drafts/:id answers 404 for a draft that does not exist (any more): it was cancelled on the AI tasks page. */
export function isDraftGone(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/** Takes a draft out of the list, for example once it is DONE. */
export function removeRunningDraft(list: RunningDraft[], draftId: string): RunningDraft[] {
  return list.filter((d) => d.draftId !== draftId);
}

/** Whether a draft with this title is already followed (letter case and surrounding spaces do not count, like the API). */
export function isTitleRunning(list: RunningDraft[], title: string): boolean {
  const wanted = title.trim().toLowerCase();
  return list.some((d) => d.title.trim().toLowerCase() === wanted);
}
