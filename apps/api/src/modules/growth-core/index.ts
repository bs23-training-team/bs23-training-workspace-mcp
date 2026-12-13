// The public surface of growth-core. Other modules (engagement) import from here only, never
// from a deeper file, so growth-core can reorganise its insides freely.

export { GrowthCoreModule } from './growth-core.module.js';
export { GrowthError } from './errors.js';
export { lockUser } from './locks.js';

// IF-01: the XP ledger. IF-03: XP rules. IF-02: levels.
export { XpLedgerService } from './xp/xp-ledger.service.js';
export type { XpLedger } from './xp/xp-ledger.types.js';
export { XpRulesService } from './xp/xp-rules.service.js';
export { kudosKey, questKey } from './xp/xp-keys.js';
export { LEVELS, type LevelsPort } from './ports/levels.port.js';
export type { Tx } from './ports/db.js';
export { levelFor } from './levels/level-set.js';
// The reward core other squads CALL (sprint, learning, assessment report a fact; growth-core decides
// the amount, the day and the key) and the streak refresh.
export { RewardService } from './xp/reward.service.js';
// Re-checks streaks and automatic badges. Sprint (E06) calls afterSprint once its sprint is saved;
// the platform scheduler calls nightly at the day change.
export { GrowthTriggersService } from './triggers/growth-triggers.service.js';
// The read side for screens (a user's growth, a PM's review queue): the snapshot facade (IF-07) composes it.
// Which users a PM may READ (the directory's rule, FR-GRW-59): other modules' PM lists use the same one.
export { pmReadableUsers } from './visibility/pm-visible-users.js';

// Ports other squads IMPLEMENT or are called through: IF-06 (sprint and calendar sources, E06/E07)
// and IF-05 (the notice layer, E01). Provide a class under the token to replace the default.
// IF-04 (engagement provides it): the badge rule KUDOS_DISTINCT_SENDERS reads kudos through it.
export { KUDOS } from './ports/kudos.port.js';

// One definition of org time (Dhaka, Monday weeks) and of "now".
export { CLOCK, systemClock, type ClockPort } from './time/clock.port.js';
export { addDays, orgToday, parseDay, weekEnd, weekStart, type DayString } from './time/org-time.js';

// Shared HTTP building blocks (the caller, the guard, the error filter, request readers) and paging.
export { MAX_PAGE, paginate, parseCursor } from './paging.js';
export { pmIdOf, userIdOf, type Actor, type RequestUser } from './http/actor.js';
export { CurrentActor, GamificationHttp, Roles } from './http/actor.guard.js';
export { bodyOf, bool, num, oneOf, query, str } from './http/parse.js';
