import type { McpTokenStatus } from "@bs23/contracts";
import { trimTrailingSlashes } from "@/lib/utils";

/** Shown with the connect command: one saved result can queue the next task, so the agent has to look again. */
export const MCP_KEEP_GOING_TEXT = "After saving a result, call list_ai_tasks again and keep going until no task is queued.";

/** The command a PM pastes into a terminal to connect Claude Code to this API. */
export function mcpAddCommand(apiUrl: string, token: string): string {
  const base = trimTrailingSlashes(apiUrl);
  return `claude mcp add --transport http bs23 ${base}/mcp --header "Authorization: Bearer ${token}"`;
}

/** Reads the "days" box: a whole number from 1 to `max`, or null when the text is not valid. */
export function parseDays(value: string, max = 30): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const days = Number(value);
  return days >= 1 && days <= max ? days : null;
}

export const statusLabel: Record<McpTokenStatus, string> = {
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
};

export const statusTone: Record<McpTokenStatus, "green" | "amber" | "gray"> = {
  active: "green",
  expired: "amber",
  revoked: "gray",
};
