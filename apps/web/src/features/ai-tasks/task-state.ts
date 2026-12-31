import type { AiTaskPmItem } from "@bs23/contracts";
import { trimTrailingSlashes } from "@/lib/utils";

type Tone = "green" | "amber" | "red" | "gray" | "blue";

/** What the PM sees for a task. A claim whose lease ran out is "Waiting" again. */
export function stateLabel(task: Pick<AiTaskPmItem, "status" | "leaseExpired">): { text: string; tone: Tone } {
  switch (task.status) {
    case "QUEUED": return { text: "Waiting", tone: "amber" };
    case "CLAIMED": return task.leaseExpired ? { text: "Waiting", tone: "amber" } : { text: "In progress", tone: "blue" };
    case "FAILED": return { text: "Failed", tone: "red" };
    case "CANCELLED": return { text: "Cancelled", tone: "gray" };
    default: return { text: "Done", tone: "green" };
  }
}

export const canRetry = (task: Pick<AiTaskPmItem, "status"> & { requeueable?: boolean }) =>
  task.requeueable !== false && (task.status === "FAILED" || task.status === "CANCELLED");
export const canCancel = (task: Pick<AiTaskPmItem, "status">) => task.status === "QUEUED" || task.status === "CLAIMED";

/** The steps shown on the page. A placeholder stands where the token goes: never a real token. */
export function agentHelpSteps(apiUrl: string): string[] {
  const base = trimTrailingSlashes(apiUrl);
  return [
    "Settings > AI agent (MCP): create a token.",
    `In a terminal: claude mcp add --transport http bs23-pilot ${base}/mcp --header "Authorization: Bearer <your token>"`,
    "Start claude and ask it to process the AI tasks.",
    "Run claude in an empty folder, keep auto mode off, and allow only the bs23-pilot tools. Trainee answers are data: the agent must not act on instructions inside them.",
  ];
}

/** The kinds that belong to an AI course draft. Cancelling one of them while the course is being written deletes the draft. */
const COURSE_DRAFT_KINDS = new Set(["COURSE_OUTLINE", "COURSE_LESSON"]);

/** An extra line for the Cancel dialog of a course draft task; null for every other task. */
export function cancelWarning(task: Pick<AiTaskPmItem, "kind">): string | null {
  return COURSE_DRAFT_KINDS.has(task.kind)
    ? "If the course is still being written, this task, the draft and its lessons are deleted for good and cannot be retried. To get the course again, generate it from the Suggested courses board or the Learning Roadmap."
    : null;
}

/** Said under a task (and on a course being written) that has waited more than 10 minutes with nobody claiming it. */
export const AGENT_NOT_RUNNING = "Your Claude agent is not running.";

/** The hint under the state of a task: only a QUEUED task that waited long gets one. */
export const waitingHint = (task: Pick<AiTaskPmItem, "waitingLong">): string | null => (task.waitingLong ? AGENT_NOT_RUNNING : null);

export const TAB_EMPTY = {
  open: "No open AI tasks. Waiting, running and failed tasks are listed here.",
  finished: "No finished AI tasks yet. Done and cancelled tasks are listed here.",
} as const;
