import type { XpSource, XpStatus } from '../../../generated/prisma/enums.js';

/**
 * The status a new XP event starts in when the caller does not pass one. New XP waits for a PM (kudos does), except quest XP
 * (awarded as soon as the PM verifies the quest) and manual adjustments (the PM made them).
 * RewardService passes AWARDED itself for an on-time sprint, a completed module (PENDING when it goes over the daily cap), a passed
 * course final and a streak milestone.
 * A suspicious kudos is created HELD by engagement, which passes that status explicitly.
 */
export function initialStatus(source: XpSource): XpStatus {
  return source === 'QUEST' || source === 'MANUAL_ADJUSTMENT' ? 'AWARDED' : 'PENDING';
}
