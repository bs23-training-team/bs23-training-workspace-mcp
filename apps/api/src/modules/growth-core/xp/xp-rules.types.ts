import type { Db } from '../ports/db.js';
import type { XpRuleEdit } from './xp-rules-input.js';

/** The XpRule values the reward core needs. The full row has more fields (kudos limits etc.). */
export interface XpRuleValues {
  onTimeSprint: number;
  verifiedModule: number;
  /** The most module XP a learner can be awarded at once in one org day. Module XP above it waits for a PM. */
  verifiedModuleDailyCap: number;
  finalAssessment: number;
  kudos: number;
  /** XP awarded each time the current streak reaches a multiple of streakMilestoneDays. */
  streakMilestone: number;
  streakMilestoneDays: number;
  /** Applied to the base amount when a PM awards a pending or held event (1 = no change). */
  pmReviewMultiplier: number;
  /** A trainee whose weekly XP fell by this percentage or more is reported to the PMs. */
  engagementDropAlertPct: number;
  /** 'HH:MM' org time. A sprint strictly before this is on time. */
  sprintCutoff: string;
}

/** The whole XpRule row as the PM sees and edits it. */
export type XpRulesAll = Required<XpRuleEdit> & { updatedById: string | null };

/** IF-03: read the one XpRule row of a workspace. */
export interface XpRulesReader {
  get(workspaceId: string, db?: Db): Promise<XpRuleValues>;
}
