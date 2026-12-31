import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { XpSource, XpStatus } from '../../../generated/prisma/enums.js';
import { GrowthError } from '../errors.js';
import { levelFor } from '../levels/level-set.js';
import { pageSize, parseCursor } from '../paging.js';
import { LEVELS, type LevelsPort } from '../ports/levels.port.js';
import { pmReadableUsers } from '../visibility/pm-visible-users.js';

/** An XP event as a PM sees it (review queue and history): with the user's name, the flag and whose user it is. */
export interface XpEventView {
  id: string;
  userId: string;
  userName: string;
  /** Always true: any PM of the workspace may decide the event (FR-GRW-59). */
  managedByYou: boolean;
  source: XpSource;
  amount: number;
  status: XpStatus;
  reason: string | null;
  flag: string | null;
  evidence: string;
  occurredOn: string;
  createdAt: string;
}

/**
 * An XP event as its OWNER sees it. The flag ("Suspicious exchange", "Weekly received cap reached") is a PM's
 * information and is never here; the user sees the status, and the reason once a PM has decided. The owner's own
 * name is not repeated.
 */
export type MyXpEventView = Omit<XpEventView, 'flag' | 'userName' | 'managedByYou'>;

export interface MyGrowth {
  /** XP that counts: AWARDED only. */
  awardedXp: number;
  /** XP waiting for a PM: PENDING and HELD. Shown separately, never added to the total. */
  pendingXp: number;
  level: string | null;
  /** The next level above the current one; null at the top level (or when the workspace has no levels). */
  nextLevel: { name: string; minXp: number } | null;
  /** XP still needed to reach `nextLevel`; null when there is no next level. */
  xpToNext: number | null;
  streak: { current: number; longest: number };
  badges: { badgeId: string; name: string; icon: string; awardedAt: string }[];
}

type XpRow = {
  id: string;
  userId: string;
  user: { name: string };
  source: XpSource;
  amount: number;
  status: XpStatus;
  reason: string | null;
  flag: string | null;
  evidence: string;
  occurredOn: Date;
  createdAt: Date;
};

const toView = (e: XpRow): XpEventView => ({
  id: e.id,
  userId: e.userId,
  userName: e.user.name,
  managedByYou: true,
  source: e.source,
  amount: e.amount,
  status: e.status,
  reason: e.reason,
  flag: e.flag,
  evidence: e.evidence,
  occurredOn: e.occurredOn.toISOString().slice(0, 10),
  createdAt: e.createdAt.toISOString(),
});

// Field by field, so the flag cannot reach a user through a spread.
const toMyView = (e: XpRow): MyXpEventView => ({
  id: e.id,
  userId: e.userId,
  source: e.source,
  amount: e.amount,
  status: e.status,
  reason: e.reason,
  evidence: e.evidence,
  occurredOn: e.occurredOn.toISOString().slice(0, 10),
  createdAt: e.createdAt.toISOString(),
});

/**
 * Reading XP for screens. A user sees only their own events (FR-GRW-23); a PM sees the events
 * of every active user, as a paged review queue and history, each marked `managedByYou` (FR-GRW-59).
 */
@Injectable()
export class XpQueryService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(LEVELS) private readonly levels: LevelsPort,
  ) {}

  /** The review queue and history as a PM reads it, newest first. `statuses` is any of the five (none = all). */
  async queue(input: {
    workspaceId: string;
    statuses?: XpStatus[];
    userId?: string;
    cursor?: string | null;
    limit?: number;
  }): Promise<{ events: XpEventView[]; nextCursor: string | null }> {
    if (input.userId) {
      const user = await this.prisma.user.findFirst({
        where: { userId: input.userId, workspaceId: input.workspaceId },
        select: { userId: true },
      });
      if (!user) throw new GrowthError('NOT_FOUND', 'User not found');
    }
    return this.page(
      {
        workspaceId: input.workspaceId,
        user: pmReadableUsers(input.workspaceId),
        ...(input.statuses?.length ? { status: { in: input.statuses } } : {}),
        ...(input.userId ? { userId: input.userId } : {}),
      },
      input.cursor,
      input.limit,
      (row) => toView(row),
    );
  }

  /** A user's own XP events, newest first. */
  async ownEvents(
    workspaceId: string,
    userId: string,
    options: { cursor?: string | null; limit?: number } = {},
  ): Promise<{ events: MyXpEventView[]; nextCursor: string | null }> {
    return this.page({ workspaceId, userId }, options.cursor, options.limit, toMyView);
  }

  /**
   * One user's summary as a PM reads it (for a profile screen): the same numbers the user sees. A PM reads every
   * user of the workspace, archived ones too (FR-GRW-59).
   */
  async userGrowth(workspaceId: string, userId: string): Promise<MyGrowth> {
    const user = await this.prisma.user.findFirst({ where: { userId, workspaceId }, select: { userId: true } });
    if (!user) {
      throw new GrowthError('NOT_FOUND', 'User not found');
    }
    return this.myGrowth(workspaceId, userId);
  }

  /** A user's own summary: level and the way to the next one, XP (awarded and waiting), streak and the badges they hold. */
  async myGrowth(workspaceId: string, userId: string): Promise<MyGrowth> {
    const [awarded, waiting, streak, awards, levels] = await Promise.all([
      this.prisma.xpEvent.aggregate({ where: { workspaceId, userId, status: 'AWARDED' }, _sum: { amount: true } }),
      this.prisma.xpEvent.aggregate({ where: { workspaceId, userId, status: { in: ['PENDING', 'HELD'] } }, _sum: { amount: true } }),
      this.prisma.streak.findUnique({ where: { userId }, select: { current: true, longest: true } }),
      this.prisma.badgeAward.findMany({
        where: { workspaceId, userId, revokedAt: null },
        orderBy: { awardedAt: 'asc' },
        select: { badgeId: true, awardedAt: true, badge: { select: { name: true, icon: true } } },
      }),
      this.levels.active(workspaceId),
    ]);
    const awardedXp = awarded._sum.amount ?? 0;
    const level = levelFor(levels, awardedXp);
    // The next level is the one with the smallest threshold above the current XP.
    const next = levels.filter((l) => l.minXp > awardedXp).sort((a, b) => a.minXp - b.minXp)[0] ?? null;
    return {
      awardedXp,
      pendingXp: waiting._sum.amount ?? 0,
      level: level?.name ?? null,
      nextLevel: next ? { name: next.name, minXp: next.minXp } : null,
      xpToNext: next ? next.minXp - awardedXp : null,
      streak: { current: streak?.current ?? 0, longest: streak?.longest ?? 0 },
      badges: awards.map((a) => ({ badgeId: a.badgeId, name: a.badge.name, icon: a.badge.icon, awardedAt: a.awardedAt.toISOString() })),
    };
  }

  private async page<V>(
    where: object,
    cursor: string | null | undefined,
    limit: number | undefined,
    view: (row: XpRow) => V,
  ): Promise<{ events: V[]; nextCursor: string | null }> {
    const skip = parseCursor(cursor);
    const take = pageSize(limit);
    const rows = await this.prisma.xpEvent.findMany({
      where,
      include: { user: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: take + 1,
    });
    return { events: rows.slice(0, take).map(view), nextCursor: rows.length > take ? String(skip + take) : null };
  }
}
