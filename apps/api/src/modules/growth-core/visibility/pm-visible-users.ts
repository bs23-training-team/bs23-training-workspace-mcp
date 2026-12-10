import type { Prisma } from '../../../generated/prisma/client.js';

/**
 * Which users a PM may READ about: XP totals, streaks and badge awards.
 *
 * It is the same rule as the directory (E02, GET /directory/users): every PM reads every active user of the
 * workspace (FR-GRW-59). Writes (decisions, adjustments, freezes, awards and revokes) follow the same
 * rule: any PM of the workspace.
 */
export function pmVisibleUsers(workspaceId: string): Prisma.UserWhereInput {
  return { workspaceId, archivedAt: null };
}

/**
 * For the XP queue, the freeze list, kudos and quest progress: every user of the workspace, archived ones too.
 * Every PM of a workspace sees every user of it, whoever created the user.
 */
export function pmReadableUsers(workspaceId: string): Prisma.UserWhereInput {
  return { workspaceId };
}
