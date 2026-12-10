import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { MCP_TOKEN_LIMITS, type McpTokenStatus } from '@bs23/contracts';

/** Every MCP token starts with this, so a leaked one is easy to recognise and to scan for. */
export const MCP_TOKEN_PREFIX = 'bs23mcp_';
/** How many characters of the token are kept in clear text to recognise it in the list. */
export const MCP_TOKEN_DISPLAY_PREFIX_LENGTH = 12;
export const DAY_MS = 24 * 60 * 60 * 1000;
/** `lastUsedAt` is written at most this often per token. */
export const LAST_USED_THROTTLE_MS = 60_000;

/** "bs23mcp_" + 32 random bytes as base64url (43 characters). */
export function generateMcpToken(): string {
  return MCP_TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

/** The only form of a token that is stored. A 256-bit random token needs no slow hash. */
export function hashMcpToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function mcpTokenDisplayPrefix(token: string): string {
  return token.slice(0, MCP_TOKEN_DISPLAY_PREFIX_LENGTH);
}

/** Cheap shape check before any database lookup. */
export function looksLikeMcpToken(value: string): boolean {
  return /^bs23mcp_[A-Za-z0-9_-]{43}$/.test(value);
}

export function mcpTokenStatus(
  token: { revokedAt: Date | null; expiresAt: Date },
  now: Date,
): McpTokenStatus {
  if (token.revokedAt) return 'revoked';
  return token.expiresAt <= now ? 'expired' : 'active';
}

/** Validates the body of POST /mcp-tokens. Throws 400 with a plain message. */
export function parseCreateMcpToken(raw: unknown): { name: string; expiresInDays: number } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new BadRequestException('Provide a name and expiresInDays.');
  }
  const { name, expiresInDays } = raw as Record<string, unknown>;
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || trimmed.length > MCP_TOKEN_LIMITS.nameMaxLength) {
    throw new BadRequestException(`name must be 1 to ${MCP_TOKEN_LIMITS.nameMaxLength} characters.`);
  }
  const days = expiresInDays === undefined ? MCP_TOKEN_LIMITS.defaultExpiresInDays : expiresInDays;
  if (
    typeof days !== 'number' ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > MCP_TOKEN_LIMITS.maxExpiresInDays
  ) {
    throw new BadRequestException(
      `expiresInDays must be a whole number from 1 to ${MCP_TOKEN_LIMITS.maxExpiresInDays}.`,
    );
  }
  return { name: trimmed, expiresInDays: days };
}
