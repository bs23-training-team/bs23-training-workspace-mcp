// Owner: E09. Types shared by apps/api and apps/web for the growth-core module.
// Already re-exported from src/index.ts: do not edit that file.
//
// These describe the routes that are built on develop. Days are "YYYY-MM-DD" (Dhaka), timestamps are
// ISO strings. Lists are paged: send `cursor` from the previous answer's `nextCursor` (null on the last page).
// A route answers an error with an HTTP status and a JSON message (401 no token, 403 wrong role or not your user).

// ---------- XP ----------

const XP_STATUSES = ['PENDING', 'AWARDED', 'HELD', 'REJECTED', 'REVERSED'] as const;
type XpStatus = (typeof XP_STATUSES)[number];

/** The statuses a PM can move an XP event to. */
const XP_DECISIONS = ['AWARDED', 'HELD', 'REJECTED', 'REVERSED'] as const;
export type XpDecision = (typeof XP_DECISIONS)[number];

const XP_SOURCES = ['ON_TIME_SPRINT', 'VERIFIED_MODULE', 'FINAL_ASSESSMENT', 'KUDOS', 'QUEST', 'MANUAL_ADJUSTMENT', 'STREAK_MILESTONE'] as const;
export type XpSource = (typeof XP_SOURCES)[number];

/** One XP event as a PM sees it (review queue and history). Only AWARDED XP counts toward the total. */
export interface XpEventView {
  id: string;
  userId: string;
  userName: string;
  /** true when the asking PM manages the user: show the decision buttons only then. */
  managedByYou: boolean;
  source: XpSource;
  amount: number;
  status: XpStatus;
  reason: string | null;
  /** For example "Suspicious exchange" or "Weekly received cap reached". */
  flag: string | null;
  evidence: string;
  occurredOn: string;
  createdAt: string;
}

/** Answer of GET /pm/xp-events (a PM sees the flag). */
export interface XpEventPage {
  events: XpEventView[];
  nextCursor: string | null;
}

/**
 * An XP event as its OWNER sees it in GET /me/xp-events. The flag is a PM's information and is never here: the user
 * sees the status, and the reason once a PM has decided. The owner's own name is not repeated.
 */
export type MyXpEventView = Omit<XpEventView, 'flag' | 'userName' | 'managedByYou'>;

/** Answer of GET /me/xp-events. */
export interface MyXpEventPage {
  events: MyXpEventView[];
  nextCursor: string | null;
}

/** Query of GET /pm/xp-events. */
export interface XpQueueQuery {
  /** One status or several joined by commas, for example "PENDING,HELD" (the waiting queue). No status means all. */
  status?: string;
  userId?: string;
  cursor?: string;
  /** Rows on one page: 20 when not sent, 100 at most. */
  limit?: number;
}

/** Answer of GET /me/growth. */
export interface MyGrowth {
  /** XP that counts: AWARDED only. */
  awardedXp: number;
  /** XP waiting for a PM (PENDING and HELD). Never added to the total. */
  pendingXp: number;
  level: string | null;
  /** The next level above the current one; null at the top level (or when the workspace has no levels). */
  nextLevel: { name: string; minXp: number } | null;
  /** XP still needed to reach `nextLevel`; null when there is no next level. */
  xpToNext: number | null;
  streak: { current: number; longest: number };
  /** Badges the user holds. */
  badges: { badgeId: string; name: string; icon: string; awardedAt: string }[];
}

/** Answer of GET /pm/users/:id/growth: one user's summary, as a PM reads it. */
export type PmUserGrowth = MyGrowth;

/** Body of POST /pm/xp-events/:id/decision. A reason is required. */
export interface DecideXpRequest {
  status: XpDecision;
  reason: string;
}

export interface DecideXpResponse {
  eventId: string;
  fromStatus: XpStatus;
  toStatus: XpStatus;
  /** The XP amount of the event after the decision (the base amount times the multiplier when pending or held XP was awarded). */
  amount: number;
  /** The amount the event was created with. */
  baseAmount: number;
  /** The PM review multiplier that was applied (1 when none). */
  multiplier: number;
}

/** Body of POST /pm/xp-adjustments. A whole number that is not 0; the total can never go below 0. */
export interface AdjustXpRequest {
  userId: string;
  amount: number;
  reason: string;
}

export interface AdjustXpResponse {
  eventId: string;
  /** The user's awarded total after this adjustment. */
  newTotal: number;
}

// ---------- XP rules and levels ----------

/** The XP rules of the workspace: answer of GET and PUT /pm/xp-rules. */
export interface XpRules {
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
  pmReviewMultiplier: number;
  engagementDropAlertPct: number;
  /** "HH:MM" Dhaka time. A sprint strictly before this is on time. */
  sprintCutoff: string;
  updatedById: string | null;
}

/** Body of PUT /pm/xp-rules: any subset of the rules, at least one. */
export type XpRulesEdit = Partial<Omit<XpRules, 'updatedById'>>;

export interface LevelInput {
  name: string;
  minXp: number;
}

/** An active level: answer of GET /levels (each item) and PUT /pm/levels. */
export interface Level extends LevelInput {
  id: string;
}

// ---------- Streak freezes ----------

const FREEZE_SOURCES = ['LEAVE', 'HOLIDAY'] as const;
export type FreezeSource = (typeof FREEZE_SOURCES)[number];

/** Body of POST /pm/streak-freezes. */
export interface GrantFreezeRequest {
  userId: string;
  date: string;
  source: FreezeSource;
  reason: string;
}

export interface GrantFreezeResponse {
  freezeId: string;
}

// ---------- Badges ----------

const BADGE_KINDS = ['BEHAVIORAL', 'SPECIAL'] as const;
type BadgeKind = (typeof BADGE_KINDS)[number];

const BADGE_RULE_TYPES = ['ON_TIME_SPRINT_STREAK', 'SPRINT_STREAK', 'KUDOS_DISTINCT_SENDERS', 'MANUAL'] as const;
export type BadgeRuleType = (typeof BADGE_RULE_TYPES)[number];

/**
 * Body of POST /pm/badges. A Behavioral badge needs a rule and a threshold of at least 1; a Special badge is MANUAL.
 * `kind` is optional: a badge with a rule is Behavioral, one without is Special. If it is sent it must match the rule.
 */
export interface CreateBadgeRequest {
  name: string;
  /** An emoji. */
  icon: string;
  kind?: BadgeKind;
  criteria: string;
  ruleType?: BadgeRuleType;
  threshold?: number | null;
}

export interface CreateBadgeResponse {
  badgeId: string;
  /** How many users already met the rule and received it at once. */
  awarded: number;
}

/** Body of POST /pm/badges/:id/awards (Special badges only). Evidence is required. */
export interface AwardBadgeRequest {
  userId: string;
  evidence: string;
}

export interface AwardBadgeResponse {
  awardId: string;
}

/** Body of POST /pm/badge-awards/:id/revoke. A reason is required. */
export interface RevokeBadgeRequest {
  reason: string;
}

export interface RetireBadgeResponse {
  retired: true;
}

export interface RevokeBadgeResponse {
  revoked: true;
}

const BADGE_AWARD_SOURCES = ['AUTOMATIC', 'MANUAL'] as const;
type BadgeAwardSource = (typeof BADGE_AWARD_SOURCES)[number];

/** The rule of a Behavioral badge. A Special badge has none. */
interface BadgeRuleView {
  type: BadgeRuleType;
  threshold: number;
}

/** What every badge in GET /badges has, for a user and for a PM. */
interface BadgeBase {
  badgeId: string;
  name: string;
  icon: string;
  kind: BadgeKind;
  criteria: string;
  rule: BadgeRuleView | null;
  /** Set when the badge is retired: it is no longer awarded, awards already given stay. */
  retiredAt: string | null;
}

/** A user's own award. The revoke reason is not here: the user gets it in the notice. */
interface MyBadgeAward {
  awardId: string;
  source: BadgeAwardSource;
  /** What the badge was awarded for: the PM's words, or the system's for an automatic award. */
  evidence: string;
  awardedAt: string;
  revokedAt: string | null;
}

/** A badge as a user sees it in GET /badges. */
export interface UserBadgeView extends BadgeBase {
  mine: MyBadgeAward | null;
  /** Where the user stands on the rule, in the rule's own unit. null for a Special badge or a badge already held. */
  progress: { value: number; threshold: number } | null;
}

/** An award as a PM sees it. */
export interface PmBadgeAward {
  awardId: string;
  userId: string;
  userName: string;
  /** true when the asking PM manages the user: show Revoke only then. */
  managedByYou: boolean;
  source: BadgeAwardSource;
  /** What the badge was awarded for. null unless `managedByYou`. */
  evidence: string | null;
  awardedAt: string;
  /** The PM who awarded it by hand. null for an automatic award: show "System". */
  awardedBy: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
}

/** A badge as a PM sees it in GET /badges: with who holds it. */
export interface PmBadgeView extends BadgeBase {
  /** The first page of holders (20), oldest award first. */
  awards: PmBadgeAward[];
  /** Send as `cursor` to GET /pm/badges/:id/awards for more holders; null when there are none. */
  awardsNextCursor: string | null;
}

/** Answer of GET /pm/badges/:id/awards?cursor=&limit=. */
export interface PmBadgeAwardPage {
  awards: PmBadgeAward[];
  nextCursor: string | null;
}

/** Answer of GET /badges?cursor=. What it holds depends on who is asking. */
export type BadgePage =
  | { viewer: 'USER'; badges: UserBadgeView[]; nextCursor: string | null }
  | { viewer: 'PM'; badges: PmBadgeView[]; nextCursor: string | null };

/** One line of GET /pm/growth-summary (the PM's Trainees tab). */
export interface PmGrowthSummaryRow {
  userId: string;
  name: string;
  /** true when the asking PM manages the user: show the change buttons only then. */
  managedByYou: boolean;
  /** XP that counts: AWARDED only. */
  awardedXp: number;
  /** XP waiting for a PM (PENDING and HELD), shown apart. */
  pendingXp: number;
  level: string | null;
  /** As stored: refreshed after a sprint and by the nightly run. */
  streak: { current: number; longest: number };
}

export interface PmGrowthSummaryPage {
  users: PmGrowthSummaryRow[];
  nextCursor: string | null;
}

// ---------- The user's own page ----------

export interface StreakWeekDay {
  date: string;
  state: 'DONE' | 'FROZEN' | 'WEEKEND' | 'MISSED' | 'UPCOMING';
}

/** Answer of GET /me/growth/insights. */
export interface GrowthInsights {
  /** The current Sunday-to-Saturday week in org time. */
  week: StreakWeekDay[];
  /** AWARDED XP per source, largest first. */
  xpBySource: { source: XpSource; xp: number }[];
  /** The AWARDED XP of each kudos the user received. */
  kudosXp: { kudosId: string; xp: number }[];
}
