import type { Tx } from './db.js';

/**
 * Notices growth-core creates. The category names match `NOTIFICATION_TYPES` in
 * packages/contracts (the notifications registry); the first four are user types, "Engagement drop" is a PM type.
 */
type GrowthNoticeCategory = 'XP decisions' | 'Level up' | 'New badge' | 'Badge revoked' | 'Engagement drop';

export interface NoticeInput {
  workspaceId: string;
  category: GrowthNoticeCategory;
  title: string;
  message: string;
  link?: string;
}

/**
 * Port to the notifications module. Always called inside the same transaction as the
 * change it reports, so a failed notice rolls the change back and a refused change creates
 * no notice. The provider is the `NotificationsService`; unit tests use FakeNotificationPort.
 */
export interface NotificationPort {
  notifyUser(tx: Tx, notice: NoticeInput & { userId: string }): Promise<void>;
  notifyPm(tx: Tx, notice: NoticeInput & { pmId: string }): Promise<void>;
}

/** Injection token for the NotificationPort provider. */
export const NOTIFICATIONS = Symbol('NOTIFICATIONS');
