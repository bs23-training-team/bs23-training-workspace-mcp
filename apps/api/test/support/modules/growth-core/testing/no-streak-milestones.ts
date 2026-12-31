/** For specs that build a StreakService but do not look at XP: the streak is recomputed and no milestone XP is paid. */
export const NO_STREAK_MILESTONES = { recordStreakMilestones: async () => ({ created: 0 }) };
