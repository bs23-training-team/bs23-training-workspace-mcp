import type { PrismaService } from '../../prisma/prisma.service.js';
import { ownerData, type AuthRole } from './account.js';

/**
 * The bell notice that goes with an account change (identity SRS FR-14): the account was created, the password was
 * changed or reset.
 *
 * The row is written inside the SAME database transaction as the change it describes, so a notice exists if and only
 * if the change was committed. It never holds a password, a token or a link with one.
 */
export type AccountNotice = {
    /** The workspace of the account the notice is about. */
    workspaceId: string;
    /** The account the notice is for. */
    account: { role: AuthRole; id: string };
    notification: { category: string; title: string; message: string; link?: string };
};

type Db = Pick<PrismaService, 'notification'>;

function noticeRow(notice: AccountNotice) {
    return {
        workspaceId: notice.workspaceId,
        ...ownerData(notice.account.role, notice.account.id),
        category: notice.notification.category,
        title: notice.notification.title,
        message: notice.notification.message,
        link: notice.notification.link ?? null,
    };
}

/** Use with the transaction client: `recordAccountNotice(tx, {...})`. */
export async function recordAccountNotice(db: Db, notice: AccountNotice): Promise<void> {
    await db.notification.create({ data: noticeRow(notice) });
}

/** The same rows as `recordAccountNotice`, written with one statement for a whole list (the user upload creates many accounts at once). */
export async function recordAccountNotices(db: Pick<PrismaService, 'notification'>, notices: readonly AccountNotice[]): Promise<void> {
    if (notices.length === 0) return;
    await db.notification.createMany({ data: notices.map(noticeRow) });
}

export const SECURITY_CATEGORY = 'Account security';
