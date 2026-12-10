import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { BadgeAwardSource, BadgeKind, BadgeRuleType } from '../../../generated/prisma/enums.js';
import { DEFAULT_PAGE, pageSize, parseCursor } from '../paging.js';
import { GrowthError } from '../errors.js';
import { KUDOS, type KudosPort } from '../ports/kudos.port.js';
import { StreakService } from '../streak/streak.service.js';
import { CLOCK, type ClockPort } from '../time/clock.port.js';
import { orgToday } from '../time/org-time.js';
import { pmVisibleUsers } from '../visibility/pm-visible-users.js';
import type { BadgeMeasures } from './badge-rules.js';

export interface BadgeRuleView {
  type: BadgeRuleType;
  threshold: number;
}

interface BadgeBase {
  badgeId: string;
  name: string;
  icon: string;
  kind: BadgeKind;
  criteria: string;
  /** null for a Special badge (a PM awards it). */
  rule: BadgeRuleView | null;
  retiredAt: string | null;
}

/** A user's own award of a badge. The revoke reason is not here: the user gets it in the notice. */
export interface MyBadgeAwardView {
  awardId: string;
  source: BadgeAwardSource;
  /** What the badge was awarded for: the PM's words, or the system's for an automatic award (FR-GRW-50). */
  evidence: string;
  awardedAt: string;
  revokedAt: string | null;
}

export interface UserBadgeView extends BadgeBase {
  mine: MyBadgeAwardView | null;
  /** Where the user stands on the rule, in the rule's own unit. null for a Special badge or a badge already held. */
  progress: { value: number; threshold: number } | null;
}

export interface PmBadgeAwardView {
  awardId: string;
  userId: string;
  userName: string;
  /** Always true: any PM of the workspace may revoke the award (FR-GRW-59). */
  managedByYou: boolean;
  source: BadgeAwardSource;
  /** What the badge was awarded for (FR-GRW-50). Any PM of the workspace reads it. */
  evidence: string | null;
  awardedAt: string;
  /** The PM who awarded it by hand. null for an automatic award: the UI shows "System". */
  awardedBy: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
}

export interface PmBadgeView extends BadgeBase {
  /** The first page of holders, oldest award first. */
  awards: PmBadgeAwardView[];
  /** The cursor for GET /pm/badges/:id/awards when there are more holders; otherwise null. */
  awardsNextCursor: string | null;
}

export interface PageInput {
  cursor?: string | null;
  limit?: number;
}

/**
 * Reading badges (FR-GRW-41 to 51). A user sees the catalogue with their own award and their progress; a PM sees
 * every badge with who holds it. Read-only: awards and revokes stay in BadgesService.
 */
@Injectable()
export class BadgesQueryService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(StreakService) private readonly streaks: StreakService,
    @Inject(KUDOS) private readonly kudos: KudosPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  /** The catalogue for a user: active badges, plus a retired badge the user holds. Oldest badge first. */
  async forUser(workspaceId: string, userId: string, input: PageInput = {}) {
    const skip = parseCursor(input.cursor);
    const take = pageSize(input.limit);
    const awards = await this.prisma.badgeAward.findMany({ where: { workspaceId, userId } });
    const held = new Map(awards.map((a) => [a.badgeId, a]));
    const rows = await this.prisma.badge.findMany({
      where: { workspaceId, OR: [{ retiredAt: null }, { id: { in: [...held.keys()] } }] },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip,
      take: take + 1,
    });
    const page = rows.slice(0, take);
    const measures = await this.measuresFor(workspaceId, userId, page.filter((b) => !isHeld(held.get(b.id))));

    const badges: UserBadgeView[] = page.map((b) => {
      const award = held.get(b.id);
      return {
        ...baseOf(b),
        mine: award
          ? {
              awardId: award.id,
              source: award.source,
              evidence: award.evidence,
              awardedAt: award.awardedAt.toISOString(),
              revokedAt: award.revokedAt ? award.revokedAt.toISOString() : null,
            }
          : null,
        progress: isHeld(award) ? null : progressOf(b.ruleType, b.threshold, measures),
      };
    });
    return { viewer: 'USER' as const, badges, nextCursor: rows.length > take ? String(skip + take) : null };
  }

  /**
   * The catalogue for a PM: every badge, retired ones too, each with the first page of its holders among the users the
   * PM can see.
   */
  async forPm(workspaceId: string, input: PageInput = {}) {
    const skip = parseCursor(input.cursor);
    const take = pageSize(input.limit);
    const rows = await this.prisma.badge.findMany({
      where: { workspaceId },
      include: {
        badgeAwards: {
          where: { workspaceId, user: pmVisibleUsers(workspaceId) },
          include: HOLDER,
          orderBy: [...OLDEST_AWARD_FIRST],
          take: DEFAULT_PAGE + 1,
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip,
      take: take + 1,
    });

    const badges: PmBadgeView[] = rows.slice(0, take).map((b) => ({
      ...baseOf(b),
      awards: b.badgeAwards.slice(0, DEFAULT_PAGE).map((a) => awardView(a)),
      awardsNextCursor: b.badgeAwards.length > DEFAULT_PAGE ? String(DEFAULT_PAGE) : null,
    }));
    return { viewer: 'PM' as const, badges, nextCursor: rows.length > take ? String(skip + take) : null };
  }

  /** One page of the holders of one badge, for a PM: what follows the first page in the catalogue. */
  async holders(workspaceId: string, badgeId: string, input: PageInput = {}) {
    const badge = await this.prisma.badge.findFirst({ where: { id: badgeId, workspaceId }, select: { id: true } });
    if (!badge) {
      throw new GrowthError('NOT_FOUND', 'Badge not found');
    }
    const skip = parseCursor(input.cursor);
    const take = pageSize(input.limit);
    const rows = await this.prisma.badgeAward.findMany({
      where: { workspaceId, badgeId, user: pmVisibleUsers(workspaceId) },
      include: HOLDER,
      orderBy: [...OLDEST_AWARD_FIRST],
      skip,
      take: take + 1,
    });
    return {
      awards: rows.slice(0, take).map((a) => awardView(a)),
      nextCursor: rows.length > take ? String(skip + take) : null,
    };
  }

  /** The numbers the rules read, for one user, only as far as the badges on this page need them. */
  private async measuresFor(
    workspaceId: string,
    userId: string,
    badges: { ruleType: BadgeRuleType }[],
  ): Promise<BadgeMeasures> {
    const measures: BadgeMeasures = {};
    if (badges.some((b) => b.ruleType === 'SPRINT_STREAK' || b.ruleType === 'ON_TIME_SPRINT_STREAK')) {
      const streak = await this.streaks.measure(workspaceId, userId, orgToday(this.clock.now()), this.prisma);
      measures.longestStreak = streak.any.longest;
      measures.longestOnTimeStreak = streak.onTime.longest;
    }
    if (badges.some((b) => b.ruleType === 'KUDOS_DISTINCT_SENDERS')) {
      measures.distinctSenders = await this.kudos.distinctApprovedSenders(this.prisma, userId);
    }
    return measures;
  }
}

const HOLDER = { user: { select: { name: true } } } as const;
const OLDEST_AWARD_FIRST = [{ awardedAt: 'asc' }, { id: 'asc' }] as const;

/** One holder as a PM sees them. Any PM of the workspace sees the evidence (FR-GRW-50). */
function awardView(
  a: {
    id: string;
    userId: string;
    source: BadgeAwardSource;
    evidence: string;
    awardedAt: Date;
    awardedById: string;
    revokedAt: Date | null;
    revokeReason: string | null;
    user: { name: string };
  },
): PmBadgeAwardView {
  return {
    awardId: a.id,
    userId: a.userId,
    userName: a.user.name,
    managedByYou: true,
    source: a.source,
    evidence: a.evidence,
    awardedAt: a.awardedAt.toISOString(),
    awardedBy: a.source === 'AUTOMATIC' ? null : a.awardedById,
    revokedAt: a.revokedAt ? a.revokedAt.toISOString() : null,
    revokeReason: a.revokeReason,
  };
}

/** A badge counts as held while its award is not revoked. */
const isHeld = (award: { revokedAt: Date | null } | undefined): boolean => award !== undefined && award.revokedAt === null;

const baseOf = (b: {
  id: string;
  name: string;
  icon: string;
  kind: BadgeKind;
  criteria: string;
  ruleType: BadgeRuleType;
  threshold: number | null;
  retiredAt: Date | null;
}): BadgeBase => ({
  badgeId: b.id,
  name: b.name,
  icon: b.icon,
  kind: b.kind,
  criteria: b.criteria,
  rule: b.ruleType !== 'MANUAL' && b.threshold !== null ? { type: b.ruleType, threshold: b.threshold } : null,
  retiredAt: b.retiredAt ? b.retiredAt.toISOString() : null,
});

/** The value the rule compares with the threshold: the same measure `ruleMet` uses, so the screen needs no rule of its own. */
function progressOf(ruleType: BadgeRuleType, threshold: number | null, measures: BadgeMeasures) {
  if (ruleType === 'MANUAL' || threshold === null) {
    return null;
  }
  const value =
    ruleType === 'SPRINT_STREAK'
      ? (measures.longestStreak ?? 0)
      : ruleType === 'ON_TIME_SPRINT_STREAK'
        ? (measures.longestOnTimeStreak ?? 0)
        : (measures.distinctSenders ?? 0);
  return { value, threshold };
}
