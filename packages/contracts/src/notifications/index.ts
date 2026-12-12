// Owner: E01. Types shared by apps/api and apps/web for the notifications module.
// Already re-exported from src/index.ts: do not edit that file.

/**
 * Who a notification type is for. A PM can switch the PM types on or off in Settings > Notifications, one check box per
 * group (see `group`). A user has no check boxes: a user always gets every notice sent to them.
 */
export type NotificationAudience = 'PM' | 'USER' | 'BOTH';

/**
 * The one list of notification types. Every module uses these names (`Notification.category`), so the Settings screen,
 * the bell and the sending modules agree. `group` is the check box of Settings > Notifications that covers the type. Most types are
 * their own group (one check box each). Only the skill analysis and assessment types of E03 share one group, so they are shown
 * or hidden together. A group is on by default (no saved choice = on).
 * Only `alwaysShown` types ignore the check box of their group.
 *
 * A PM's saved choice is one `NotificationPreference` row per group: its `category` column holds the GROUP name (for example
 * "Skill analysis assessment" or "Course request"), `enabled` is the check box. No row means on. A user has no rows.
 * Switching off a group keeps its notices out of the bell only; the notices are still saved, and a retake request that waits
 * for a decision stays in the "Retake requests" list of the PM Assessment page (E03: `GET /assessment/retakes`).
 */
export const NOTIFICATION_TYPES = [
  // E01 identity: account created, password changed or reset (security: never hidden)
  { category: 'Account security', audience: 'BOTH', group: 'Account security', alwaysShown: true },
  // E03: skill analysis and assessment (one check box; Retake request hides with it)
  { category: 'Assessment', audience: 'PM', group: 'Skill analysis assessment' },
  { category: 'Skill report submitted', audience: 'PM', group: 'Skill analysis assessment' },
  { category: 'Appeal', audience: 'PM', group: 'Skill analysis assessment' },
  { category: 'Retake request', audience: 'PM', group: 'Skill analysis assessment' },
  { category: 'Assessment result', audience: 'USER', group: 'Skill analysis assessment' },
  { category: 'Retake decided', audience: 'USER', group: 'Skill analysis assessment' },
  // E04 / E05 courses
  { category: 'Course assigned', audience: 'USER', group: 'Course assigned' },
  { category: 'Course request', audience: 'PM', group: 'Course request' },
  { category: 'Course request decided', audience: 'USER', group: 'Course request decided' },
  // E07 attendance, leave and meetings
  { category: 'Leave requested', audience: 'PM', group: 'Leave requested' },
  { category: 'Leave decided', audience: 'USER', group: 'Leave decided' },
  { category: 'DS meeting scheduled', audience: 'USER', group: 'DS meeting scheduled' },
  // E06 sprint
  { category: 'Sprint awaiting review', audience: 'PM', group: 'Sprint awaiting review' },
  { category: 'Sprint verified', audience: 'USER', group: 'Sprint verified' },
  // E10 engagement
  { category: 'Kudos received', audience: 'USER', group: 'Kudos received' },
  { category: 'Suspicious kudos', audience: 'PM', group: 'Suspicious kudos' },
  // E09 gamification-core
  { category: 'Level up', audience: 'USER', group: 'Level up' },
  { category: 'XP decisions', audience: 'USER', group: 'XP decisions' },
  { category: 'New badge', audience: 'USER', group: 'New badge' },
  { category: 'Badge revoked', audience: 'USER', group: 'Badge revoked' },
  // E12 Progress Check: assigned to the user, handed in to the PM
  { category: 'Progress Check assigned', audience: 'USER', group: 'Progress Check' },
  { category: 'Progress Check submitted', audience: 'PM', group: 'Progress Check' },
  { category: 'Final assessment', audience: 'PM', group: 'Progress Check' },
  { category: 'Progress Check result', audience: 'USER', group: 'Progress Check' },
] as const satisfies readonly {
  category: string;
  audience: NotificationAudience;
  group: string;
  alwaysShown?: boolean;
}[];

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export type NotificationCategory = NotificationType['category'];
export type NotificationGroup = NotificationType['group'];

export const NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = NOTIFICATION_TYPES.map((t) => t.category);

/** The check box (group) a type belongs to. */
export function notificationGroupOf(category: NotificationCategory): NotificationGroup {
  return NOTIFICATION_TYPES.find((t) => t.category === category)!.group;
}

/** Types that ignore the check box of their group (never hidden from the bell). */
export const ALWAYS_SHOWN_CATEGORIES: readonly NotificationCategory[] = NOTIFICATION_TYPES.filter(
  (t) => 'alwaysShown' in t && t.alwaysShown,
).map((t) => t.category);

/**
 * The check boxes of a PM's Settings > Notifications, in list order: every group that has at least one type for a PM.
 * `locked` is true for a group made only of always-shown types (shown ticked and greyed out).
 */
export const PM_NOTIFICATION_GROUPS: readonly { group: NotificationGroup; locked: boolean }[] = (() => {
  const groups: { group: NotificationGroup; locked: boolean }[] = [];
  for (const t of NOTIFICATION_TYPES) {
    if (t.audience === 'USER') continue;
    const found = groups.find((g) => g.group === t.group);
    const locked = 'alwaysShown' in t && t.alwaysShown === true;
    if (!found) groups.push({ group: t.group, locked });
    else found.locked = found.locked && locked;
  }
  return groups;
})();

export function isNotificationCategory(value: string): value is NotificationCategory {
  return (NOTIFICATION_CATEGORIES as readonly string[]).includes(value);
}

// ---------- The bell: what GET /notifications and its sister routes answer ----------

export const DEFAULT_NOTIFICATIONS_PAGE_SIZE = 20;
export const MAX_NOTIFICATIONS_PAGE_SIZE = 50;

/** One notice of the signed-in account (a PM or a user), as the bell shows it. */
export interface NotificationItem {
  id: string;
  /** One of the types in `NOTIFICATION_TYPES`. */
  category: string;
  title: string;
  message: string;
  /** The page that opens when the notice is clicked. */
  link: string | null;
  /** ISO date-time when it was read, or null while it is unread. */
  readAt: string | null;
  /** ISO date-time. */
  createdAt: string;
}

/** Query of GET /notifications. Both fields are optional. */
export interface NotificationListQuery {
  /** `nextCursor` of the previous answer. */
  cursor?: string;
  /** Rows per page. Default 20, maximum 50. */
  limit?: number;
}

/** The newest notices first. Only the notices of the signed-in account. */
export interface NotificationListResponse {
  items: NotificationItem[];
  /** Send it as `cursor` for the next page. null on the last page. */
  nextCursor: string | null;
}

/** Answer of GET /notifications/unread-count: the red number on the bell. */
export interface UnreadCountResponse {
  count: number;
}

// ---------- The PM's check boxes: Settings > Notifications ----------

/** One check box of a PM's Settings > Notifications. `group` is its name and the key to change it. */
export interface NotificationPreferenceItem {
  group: string;
  /** true = its notices reach the bell. A group with no saved choice is on. */
  enabled: boolean;
  /** true = the box cannot be switched off (shown ticked and greyed out). */
  locked: boolean;
}

/** Answer of GET /notifications/preferences (PM only): every check box, in list order. */
export interface NotificationPreferencesResponse {
  items: NotificationPreferenceItem[];
}

/** Body of PUT /notifications/preferences (PM only). Answer: `NotificationPreferencesResponse`. */
export interface UpdateNotificationPreferenceRequest {
  /** The name of one check box (see `PM_NOTIFICATION_GROUPS`). */
  group: string;
  enabled: boolean;
}
