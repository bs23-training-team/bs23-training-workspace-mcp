import type { McpTokenStatus } from "@bs23/contracts";

/** The command a PM pastes into a terminal to connect Claude Code to this API. */
export function mcpAddCommand(apiUrl: string, token: string): string {
  const base = apiUrl.replace(/\/+$/, "");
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
