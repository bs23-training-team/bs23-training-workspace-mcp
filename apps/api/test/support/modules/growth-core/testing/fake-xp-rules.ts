import type { XpRulesReader, XpRuleValues } from '../../../../../src/modules/growth-core/xp/xp-rules.types.js';

export const DEFAULT_RULES: XpRuleValues = {
  onTimeSprint: 20,
  verifiedModule: 10,
  verifiedModuleDailyCap: 30,
  finalAssessment: 40,
  kudos: 5,
  streakMilestone: 25,
  streakMilestoneDays: 5,
  pmReviewMultiplier: 1,
  engagementDropAlertPct: 30,
  sprintCutoff: '10:00',
};

/** Returns the rule values you set (defaults match the schema defaults). */
export class FakeXpRules implements XpRulesReader {
  constructor(public values: XpRuleValues = { ...DEFAULT_RULES }) {}

  async get(): Promise<XpRuleValues> {
    return { ...this.values };
  }
}
