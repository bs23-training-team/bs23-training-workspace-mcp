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
  if (state.status === "ASSEMBLING") return "The lessons are ready. The course is being built. This page checks every 15 seconds.";
  if (state.status === "WRITING_ASSESSMENT") {
    return "The lessons are ready. The AI agent is now writing the final assessment. This page checks every 15 seconds.";
  }
  return `The course is being written by the AI agent: ${state.lessonsReady} of ${state.lessonsTotal} lessons ready. This page checks every 15 seconds.`;
}

/** The stage of an AI course, as a short badge: writing lessons / building the course / writing the final assessment. */
export function draftStage(status: DraftStatus | undefined): string {
  if (status === "ASSEMBLING") return "Building the course";
  return status === "WRITING_ASSESSMENT" ? "Writing the final assessment" : "Writing lessons";
}
