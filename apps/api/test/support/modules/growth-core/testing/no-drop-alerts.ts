/** For specs that build a GrowthTriggersService but do not look at the Monday alert: it checks nothing and tells nobody. */
export const NO_DROP_ALERTS = { runWeekly: async () => ({ checked: 0, alerted: 0, notices: 0, failed: 0 }) };
