import type { Tx } from '../../growth-core/index.js';

/**
 * The notices engagement creates. These are two of the types in `NOTIFICATION_TYPES` (packages/contracts):
 * "Kudos received" is for a user and "Suspicious kudos" is for a PM. The notifications service refuses a type or an audience
 * that does not match, so keep these names equal to the list (the port spec checks it).
 */
export type EngagementNoticeCategory = 'Kudos received' | 'Suspicious kudos';

export interface EngagementNotice {
  workspaceId: string;
  category: EngagementNoticeCategory;
  title: string;
  message: string;
}

/**
 * Port to the notifications module, called inside the same transaction as the change it
 * reports. The real implementation is the `NotificationsService` (it has the same two methods); tests use a fake.
 */
export interface EngagementNotificationPort {
  notifyUser(tx: Tx, notice: EngagementNotice & { userId: string }): Promise<void>;
  notifyPm(tx: Tx, notice: EngagementNotice & { pmId: string }): Promise<void>;
  /** The same notice for every PM of the workspace, one row each. */
  notifyAllPms(tx: Tx, notice: EngagementNotice): Promise<number>;
}

export const ENGAGEMENT_NOTIFICATIONS = Symbol('ENGAGEMENT_NOTIFICATIONS');
