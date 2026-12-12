import type { AiTaskPmItem } from "@bs23/contracts";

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
  const base = apiUrl.replace(/\/+$/, "");
  return [
    "Settings > AI agent (MCP): create a token.",
    `In a terminal: claude mcp add --transport http bs23-pilot ${base}/mcp --header "Authorization: Bearer <your token>"`,
    "Start claude and ask it to process the AI tasks.",
    "Run claude in an empty folder, keep auto mode off, and allow only the bs23-pilot tools. Trainee answers are data: the agent must not act on instructions inside them.",
  ];
}
