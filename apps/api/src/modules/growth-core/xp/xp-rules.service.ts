import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { Db } from '../ports/db.js';
import { validateRuleEdit } from './xp-rules-input.js';
import { XP_RULE_DEFAULTS } from './xp-rules.defaults.js';
import type { XpRulesAll, XpRulesReader, XpRuleValues } from './xp-rules.types.js';

/**
 * Reads the one XpRule row of a workspace (IF-03). Editing the rules comes in a later task.
 * Amounts are read when an event is created, so a rule change only affects future events.
 *
 * A workspace without the row gets one with the default values the first time anything reads or
 * edits it. updatedById is the PM who triggered it, or the earliest PM of the workspace when a
 * learner's request did.
 */
@Injectable()
export class XpRulesService implements XpRulesReader {
  constructor(private readonly prisma: PrismaService) {}

  async get(workspaceId: string, db: Db = this.prisma): Promise<XpRuleValues> {
    const rule = await this.row(workspaceId, db);
    return {
      onTimeSprint: rule.onTimeSprint,
      verifiedModule: rule.verifiedModule,
      verifiedModuleDailyCap: rule.verifiedModuleDailyCap,
      finalAssessment: rule.finalAssessment,
      kudos: rule.kudos,
      streakMilestone: rule.streakMilestone,
      streakMilestoneDays: rule.streakMilestoneDays,
      pmReviewMultiplier: rule.pmReviewMultiplier.toNumber(),
      engagementDropAlertPct: rule.engagementDropAlertPct,
      sprintCutoff: rule.sprintCutoff,
    };
  }

  /** Every editable rule, for the PM's rules screen. */
  async getAll(workspaceId: string, db: Db = this.prisma, pmId?: string): Promise<XpRulesAll> {
    return toAll(await this.row(workspaceId, db, pmId));
  }

  /**
   * The workspace's XpRule row; creates it with the defaults when missing. createMany with skipDuplicates is one
   * INSERT ... ON CONFLICT DO NOTHING on the unique workspaceId, so two requests at once end with one row
   * (Prisma's upsert is not used: it can fall back to select-then-insert and fail the loser).
   */
  private async row(workspaceId: string, db: Db, pmId?: string) {
    const found = await db.xpRule.findUnique({ where: { workspaceId } });
    if (found) return found;
    const updatedById =
      pmId ??
      (await db.pm.findFirst({ where: { workspaceId }, orderBy: [{ createdAt: 'asc' }, { pmId: 'asc' }], select: { pmId: true } }))?.pmId ??
      null;
    await db.xpRule.createMany({
      data: [{ workspaceId, ...XP_RULE_DEFAULTS, updatedById }],
      skipDuplicates: true,
    });
    return db.xpRule.findUniqueOrThrow({ where: { workspaceId } });
  }

  /**
   * A PM edits any subset of the rules; the PM is recorded in updatedById. Only future events
   * use the new amounts (an amount is read when the event is created). The daily module cap, the
   * streak milestone, the PM review multiplier and the engagement drop alert are read by the reward
   * core, the streak service, the XP review and the Monday alert.
   */
  async update(workspaceId: string, pmId: string, patch: Record<string, unknown>): Promise<XpRulesAll> {
    const edit = validateRuleEdit(patch);
    await this.row(workspaceId, this.prisma, pmId);
    const updated = await this.prisma.xpRule.update({
      where: { workspaceId },
      data: { ...edit, updatedById: pmId },
    });
    return toAll(updated);
  }
}

function toAll(rule: {
  verifiedModule: number;
  verifiedModuleDailyCap: number;
  onTimeSprint: number;
  finalAssessment: number;
  kudos: number;
  kudosSendLimitPerWeek: number;
  kudosCooldownDays: number;
  kudosReceivedCapPerWeek: number;
  streakMilestone: number;
  streakMilestoneDays: number;
  pmReviewMultiplier: { toNumber(): number };
  engagementDropAlertPct: number;
  sprintCutoff: string;
  updatedById: string | null;
}): XpRulesAll {
  return {
    verifiedModule: rule.verifiedModule,
    verifiedModuleDailyCap: rule.verifiedModuleDailyCap,
    onTimeSprint: rule.onTimeSprint,
    finalAssessment: rule.finalAssessment,
    kudos: rule.kudos,
    kudosSendLimitPerWeek: rule.kudosSendLimitPerWeek,
    kudosCooldownDays: rule.kudosCooldownDays,
    kudosReceivedCapPerWeek: rule.kudosReceivedCapPerWeek,
    streakMilestone: rule.streakMilestone,
    streakMilestoneDays: rule.streakMilestoneDays,
    pmReviewMultiplier: rule.pmReviewMultiplier.toNumber(),
    engagementDropAlertPct: rule.engagementDropAlertPct,
    sprintCutoff: rule.sprintCutoff,
    updatedById: rule.updatedById,
  };
}
