// MCP pilot. Types shared by apps/api and apps/web for the PM's MCP tokens (Settings > AI agent (MCP)).

/** `active` can be used, `expired` passed its expiry date, `revoked` was switched off by the PM. */
export type McpTokenStatus = 'active' | 'expired' | 'revoked';

/** POST /mcp-tokens. `expiresInDays` is a whole number from 1 to 30 and defaults to 30. */
export type CreateMcpTokenRequest = {
  name: string;
  expiresInDays?: number;
};

/** One token as the list shows it. Never the hash and never the plaintext. */
export type McpTokenSummary = {
  id: string;
  name: string;
  /** The first 12 characters of the token, to recognise it. Not enough to use it. */
  tokenPrefix: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: McpTokenStatus;
};

/** The answer to POST /mcp-tokens. `token` is the plaintext and is returned this one time only. */
export type CreateMcpTokenResponse = McpTokenSummary & {
  token: string;
};

/** Limits the API enforces and the web form shows. */
export const MCP_TOKEN_LIMITS = {
  nameMaxLength: 60,
  maxExpiresInDays: 30,
  defaultExpiresInDays: 30,
  maxActivePerPm: 5,
} as const;

/** GET /pm/ai-tasks/summary. waiting = queued, or claimed with a lease that ran out; inProgress = claimed with a live lease. */
export type AiTaskPmSummary = { waiting: number; inProgress: number; failed: number };

export type AiTaskPmStatus = 'QUEUED' | 'CLAIMED' | 'DONE' | 'FAILED' | 'CANCELLED';

/** One row of GET /pm/ai-tasks. `label` is for PM pages only and may name a trainee. */
export type AiTaskPmItem = {
  id: string;
  kind: string;
  status: AiTaskPmStatus;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  claimedBy: string | null;
  leaseExpired: boolean;
  /** True for a QUEUED task that nobody claimed for more than 10 minutes: the PM's Claude agent is probably not running. */
  waitingLong: boolean;
  /** False when no handler exists for this kind any more, so Retry is not offered. */
  requeueable: boolean;
  label: string;
};
