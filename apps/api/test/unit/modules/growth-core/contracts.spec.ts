import type * as C from '@bs23/contracts';
import type { BadgesQueryService } from '../../../../src/modules/growth-core/badges/badges-query.service.js';
import type { ActiveLevel } from '../../../../src/modules/growth-core/levels/level-set.js';
import type { PmGrowthSummaryService } from '../../../../src/modules/growth-core/xp/pm-growth-summary.service.js';
import type { AdjustResult } from '../../../../src/modules/growth-core/xp/xp-adjustment.service.js';
import type { MyGrowth, MyXpEventView, XpEventView, XpQueryService } from '../../../../src/modules/growth-core/xp/xp-query.service.js';
import type { DecideResult } from '../../../../src/modules/growth-core/xp/xp-review.service.js';
import type { XpRulesAll } from '../../../../src/modules/growth-core/xp/xp-rules.types.js';

// The types in packages/contracts (growth-core) must describe what the routes really return. This file is checked by
// `pnpm typecheck`: if a service result and its contract type drift apart, it stops compiling.

/** true only when both types are exactly the same (same fields, same types). */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// Every entry must be `true`: a `false` is a compile error.
const checks: [
  Same<XpEventView, C.XpEventView>,
  Same<MyGrowth, C.MyGrowth>,
  Same<DecideResult, C.DecideXpResponse>,
  Same<AdjustResult, C.AdjustXpResponse>,
  Same<XpRulesAll, C.XpRules>,
  Same<ActiveLevel, C.Level>,
  // The read side for the screens: GET /badges (user and PM) and GET /pm/growth-summary.
  Same<Awaited<ReturnType<BadgesQueryService['forUser']>>, Extract<C.BadgePage, { viewer: 'USER' }>>,
  Same<Awaited<ReturnType<BadgesQueryService['forPm']>>, Extract<C.BadgePage, { viewer: 'PM' }>>,
  Same<Awaited<ReturnType<BadgesQueryService['holders']>>, C.PmBadgeAwardPage>,
  Same<Awaited<ReturnType<PmGrowthSummaryService['page']>>, C.PmGrowthSummaryPage>,
  // Privacy: a user's own XP events carry no flag ("Suspicious exchange" is a PM's information).
  Same<MyXpEventView, C.MyXpEventView>,
  Same<Awaited<ReturnType<XpQueryService['ownEvents']>>, C.MyXpEventPage>,
  Same<Awaited<ReturnType<XpQueryService['userGrowth']>>, C.PmUserGrowth>,
] = [true, true, true, true, true, true, true, true, true, true, true, true, true];

describe('growth-core contract types match the services', () => {
  it('every response type in packages/contracts equals or fits the service result (compile-time)', () => {
    expect(checks.every(Boolean)).toBe(true);
  });
});
