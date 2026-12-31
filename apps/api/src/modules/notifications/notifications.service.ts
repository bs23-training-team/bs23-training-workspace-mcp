import { Injectable } from '@nestjs/common';
import { isNotificationCategory, NOTIFICATION_TYPES, type NotificationCategory } from '@bs23/contracts';
import type { PrismaService } from '../../prisma/prisma.service.js';

/** A Prisma client or transaction client: the notice is written with the same transaction as the change it reports. */
type Db = Pick<PrismaService, 'notification'>;
/** Same, and it can also read the PMs of the workspace (for `notifyAllPms`). */
type DbWithPms = Pick<PrismaService, 'notification' | 'pm'>;

interface NoticeText {
  workspaceId: string;
  /** One of the types in `NOTIFICATION_TYPES` (packages/contracts). */
  category: NotificationCategory;
  title: string;
  message: string;
  /** The page that opens when the notice is clicked. */
  link?: string;
  /** The retake request this notice is about (a "Retake decided" notice), so the bell does not also compute the same decision. */
  retakeRequestId?: string;
}

export type PmNotice = NoticeText & { pmId: string };
export type UserNotice = NoticeText & { userId: string };

/**
 * The one way every module sends a bell notice. The `Notification` table holds the notices of PMs and users: each row
 * has `pmId` or `userId`, never both. Call it with the transaction client of the change it reports, so a refused change leaves
 * no notice and a failed notice rolls the change back.
 *
 * `category` must be one of the types in the contracts (`NOTIFICATION_TYPES`), and it must be a type for that audience: a PM
 * notice cannot use a user-only type and the other way round. A wrong call is a bug of the sending module, so it throws (and the
 * caller's transaction rolls back) instead of saving a notice nobody can read. The sender chooses the title, the message and the
 * link, because only the sender knows the dates, the names and the result.
 *
 * The two methods have the shape of the notification ports of the other modules (sprint, growth-core, engagement), so a module can use this
 * service in place of its no-op port.
 */
@Injectable()
export class NotificationsService {
  /** A notice for a PM. */
  async notifyPm(db: Db, notice: PmNotice): Promise<void> {
    assertAudience(notice.category, 'PM');
    await db.notification.create({
      data: {
        workspaceId: notice.workspaceId,
        pmId: notice.pmId,
        category: notice.category,
        title: notice.title,
        message: notice.message,
        link: notice.link ?? null,
        ...(notice.retakeRequestId ? { retakeRequestId: notice.retakeRequestId } : {}),
      },
    });
  }

  /**
   * The same notice for every PM of the workspace, one `Notification` row per PM. Each row is written by `notifyPm`, so it is that
   * PM's own row: read and unread state are per PM, and each PM's Settings > Notifications still decides whether the bell shows it.
   * Another workspace is never touched: the PMs are read with `workspaceId`.
   *
   * A PM has no "inactive" or "archived" marker in the schema (`Pm` has no such column, and no code removes or disables a PM), so
   * every PM of the workspace is a recipient. When such a marker exists, this query is the one place to filter on it.
   *
   * Returns how many PMs were notified. A workspace with no PM sends nothing.
   */
  async notifyAllPms(db: DbWithPms, notice: NoticeText): Promise<number> {
    const pms = await db.pm.findMany({
      where: { workspaceId: notice.workspaceId },
      select: { pmId: true },
      orderBy: { pmId: 'asc' },
    });
    for (const { pmId } of pms) {
      await this.notifyPm(db, { ...notice, pmId });
    }
    return pms.length;
  }

  /** A notice for a user. */
  async notifyUser(db: Db, notice: UserNotice): Promise<void> {
    assertAudience(notice.category, 'USER');
    await db.notification.create({
      data: {
        workspaceId: notice.workspaceId,
        userId: notice.userId,
        category: notice.category,
        title: notice.title,
        message: notice.message,
        link: notice.link ?? null,
        ...(notice.retakeRequestId ? { retakeRequestId: notice.retakeRequestId } : {}),
      },
    });
  }
}

function assertAudience(category: string, who: 'PM' | 'USER'): void {
  if (!isNotificationCategory(category)) {
    throw new Error(`Unknown notification type "${category}". Add it to NOTIFICATION_TYPES in packages/contracts.`);
  }
  const type = NOTIFICATION_TYPES.find((t) => t.category === category)!;
  if (type.audience !== 'BOTH' && type.audience !== who) {
    throw new Error(`The notification type "${category}" is for ${type.audience === 'PM' ? 'PMs' : 'users'}, not for ${who === 'PM' ? 'PMs' : 'users'}.`);
  }
}
