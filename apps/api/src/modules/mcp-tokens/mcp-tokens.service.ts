import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  MCP_TOKEN_LIMITS,
  type CreateMcpTokenResponse,
  type McpTokenSummary,
} from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import {
  DAY_MS,
  LAST_USED_THROTTLE_MS,
  generateMcpToken,
  hashMcpToken,
  looksLikeMcpToken,
  mcpTokenDisplayPrefix,
  mcpTokenStatus,
  parseCreateMcpToken,
} from './mcp-token.js';

const summaryFields = {
  id: true,
  name: true,
  tokenPrefix: true,
  createdAt: true,
  expiresAt: true,
  lastUsedAt: true,
  revokedAt: true,
} as const;

type TokenRow = {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

function summary(row: TokenRow, now: Date): McpTokenSummary {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    status: mcpTokenStatus(row, now),
  };
}

export type McpIdentity = { tokenId: string; pmId: string; workspaceId: string };

@Injectable()
export class McpTokensService {
  constructor(private readonly prisma: PrismaService) {}

  async create(actor: AuthUserPayload, raw: unknown): Promise<CreateMcpTokenResponse> {
    const { name, expiresInDays } = parseCreateMcpToken(raw);
    const now = new Date();
    const token = generateMcpToken();
    const row = await this.prisma.$transaction(async (tx) => {
      // One PM creating two tokens at once must not get past the limit: serialise per PM.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'mcp-token:' + actor.sub}))`;
      const active = await tx.mcpToken.count({
        where: { pmId: actor.sub, workspaceId: actor.workspaceId, revokedAt: null, expiresAt: { gt: now } },
      });
      if (active >= MCP_TOKEN_LIMITS.maxActivePerPm) {
        throw new ConflictException(
          `You already have ${MCP_TOKEN_LIMITS.maxActivePerPm} active tokens. Revoke one first.`,
        );
      }
      return tx.mcpToken.create({
        data: {
          workspaceId: actor.workspaceId,
          pmId: actor.sub,
          name,
          tokenPrefix: mcpTokenDisplayPrefix(token),
          tokenHash: hashMcpToken(token),
          expiresAt: new Date(now.getTime() + expiresInDays * DAY_MS),
        },
        select: summaryFields,
      });
    });
    return { ...summary(row, now), token };
  }

  async list(actor: AuthUserPayload): Promise<McpTokenSummary[]> {
    const now = new Date();
    const rows = await this.prisma.mcpToken.findMany({
      where: { pmId: actor.sub, workspaceId: actor.workspaceId },
      orderBy: { createdAt: 'desc' },
      select: summaryFields,
    });
    return rows.map((row) => summary(row, now));
  }

  /** Revokes the caller's own token. Anyone else's (or an unknown id) answers 404. Revoking twice is fine. */
  async revoke(actor: AuthUserPayload, id: string): Promise<McpTokenSummary> {
    const now = new Date();
    const own = { id, pmId: actor.sub, workspaceId: actor.workspaceId };
    await this.prisma.mcpToken.updateMany({
      where: { ...own, revokedAt: null },
      data: { revokedAt: now },
    });
    const row = await this.prisma.mcpToken.findFirst({ where: own, select: summaryFields });
    if (!row) throw new NotFoundException('Token not found.');
    return summary(row, now);
  }

  /**
   * Turns a raw bearer token into who is calling, or null. Not used by any route yet (the /mcp endpoint comes next).
   * Rejects an unknown, revoked or expired token, and a PM who is no longer in the token's workspace.
   * `lastUsedAt` is written at most once a minute.
   */
  async authenticate(rawToken: string): Promise<McpIdentity | null> {
    if (!looksLikeMcpToken(rawToken)) return null;
    const row = await this.prisma.mcpToken.findUnique({
      where: { tokenHash: hashMcpToken(rawToken) },
      select: {
        id: true,
        pmId: true,
        workspaceId: true,
        expiresAt: true,
        revokedAt: true,
        pm: { select: { workspaceId: true } },
      },
    });
    const now = new Date();
    if (!row || row.revokedAt || row.expiresAt <= now) return null;
    if (!row.pm || row.pm.workspaceId !== row.workspaceId) return null;
    await this.prisma.mcpToken.updateMany({
      where: {
        id: row.id,
        OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(now.getTime() - LAST_USED_THROTTLE_MS) } }],
      },
      data: { lastUsedAt: now },
    });
    return { tokenId: row.id, pmId: row.pmId, workspaceId: row.workspaceId };
  }
}
