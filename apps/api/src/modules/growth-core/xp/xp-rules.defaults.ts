/**
 * The XP rules a new workspace starts with. One place for the values: the dev seed, the operator
 * command that provisions the first PM, and the service that fills a missing row all use it.
 * They match the column defaults of the XpRule model in schema.prisma.
 */
export const XP_RULE_DEFAULTS = {
  verifiedModule: 10,
  verifiedModuleDailyCap: 30,
  onTimeSprint: 20,
  finalAssessment: 40,
  kudos: 5,
  kudosSendLimitPerWeek: 3,
  kudosCooldownDays: 7,
  kudosReceivedCapPerWeek: 15,
  streakMilestone: 25,
  streakMilestoneDays: 5,
  pmReviewMultiplier: 1,
  engagementDropAlertPct: 30,
  sprintCutoff: '10:00',
} as const;
