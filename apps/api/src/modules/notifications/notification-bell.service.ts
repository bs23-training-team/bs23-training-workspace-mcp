import { Injectable, NotFoundException } from '@nestjs/common';
import {
  DEFAULT_NOTIFICATIONS_PAGE_SIZE,
  MAX_NOTIFICATIONS_PAGE_SIZE,
  type NotificationItem,
  type NotificationListQuery,
  type NotificationListResponse,
  type UnreadCountResponse,
} from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { hiddenCategoriesOf, NotificationPreferenceService } from './notification-preference.service.js';

/** The signed-in account, taken from `req.user`: a PM (`pmId`) or a user (`userId`). */
export interface BellOwner {
  workspaceId: string;
  pmId?: string;
  userId?: string;
}

/**
 * The bell of one account: its list of notices, the unread count and "mark as read". The `Notification` table holds the notices
 * of PMs and users; an account only ever reads and changes its own rows (`pmId` for a PM, `userId` for a user, in its own workspace).
 * Nobody creates, edits or deletes a notice here: notices come from the other modules through `NotificationsService`.
 *
 * A PM can switch groups off in Settings > Notifications: the notices of a switched-off group (always-shown types excepted) are left
 * out of the list, the unread count and "mark all as read" (they stay unread, and come back if the PM switches the group on again).
 * A user has no check boxes: nothing is left out.
 */
@Injectable()
export class NotificationBellService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly preferences: NotificationPreferenceService,
  ) {}

  /** The newest notices first, with keyset paging. */
  async list(owner: BellOwner, query: NotificationListQuery): Promise<NotificationListResponse> {
    const limit = Math.min(Math.max(query.limit ?? DEFAULT_NOTIFICATIONS_PAGE_SIZE, 1), MAX_NOTIFICATIONS_PAGE_SIZE);

    const shown = await this.shownRows(owner);

    // The cursor is the id of the last row of the previous page. It must be one of the rows this account sees.
    if (query.cursor) {
      const own = await this.prisma.notification.findFirst({
        where: { ...shown, id: query.cursor },
        select: { id: true },
      });
      if (!own) return { items: [], nextCursor: null };
    }

    const rows = await this.prisma.notification.findMany({
      where: shown,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor && { cursor: { id: query.cursor }, skip: 1 }),
      select: { id: true, category: true, title: true, message: true, link: true, readAt: true, createdAt: true },
    });

    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: page.map(toItem), nextCursor: rows.length > limit && last ? last.id : null };
  }

  /** The red number on the bell: the unread notices of this account. */
  async unreadCount(owner: BellOwner): Promise<UnreadCountResponse> {
    return { count: await this.prisma.notification.count({ where: { ...(await this.shownRows(owner)), readAt: null } }) };
  }

  /** The rows this account sees: its own rows, minus the groups a PM switched off (a user is never filtered). */
  private async shownRows(owner: BellOwner) {
    if (!owner.pmId) return ownRows(owner);
    const hidden = hiddenCategoriesOf(await this.preferences.switchedOffGroups({ workspaceId: owner.workspaceId, pmId: owner.pmId }));
    return { ...ownRows(owner), ...(hidden.length > 0 && { category: { notIn: hidden } }) };
  }

  /** Marks one notice read. Another account's notice is "not found". Marking a read notice again changes nothing. */
  async markRead(owner: BellOwner, id: string): Promise<void> {
    const own = await this.prisma.notification.findFirst({ where: { ...ownRows(owner), id }, select: { id: true } });
    if (!own) throw new NotFoundException('Notification not found.');
    await this.prisma.notification.updateMany({ where: { ...ownRows(owner), id, readAt: null }, data: { readAt: new Date() } });
  }

  /**
   * "Mark all as read": every unread notice of this account, except a retake request that still waits for a decision (FR-NOT-02:
   * it stays unread until the request is decided).
   */
  async markAllRead(owner: BellOwner): Promise<void> {
    await this.prisma.notification.updateMany({
      where: {
        ...(await this.shownRows(owner)),
        readAt: null,
        NOT: { retakeRequest: { is: { status: 'PENDING' } } },
      },
      data: { readAt: new Date() },
    });
  }
}

/** Only the rows of this account, in its workspace: a PM by `pmId`, a user by `userId`. */
function ownRows(owner: BellOwner) {
  return {
    workspaceId: owner.workspaceId,
    ...(owner.pmId ? { pmId: owner.pmId } : { userId: owner.userId ?? '' }),
  };
}

function toItem(row: {
  id: string;
  category: string;
  title: string;
  message: string;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}): NotificationItem {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    message: row.message,
    link: row.link,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}
