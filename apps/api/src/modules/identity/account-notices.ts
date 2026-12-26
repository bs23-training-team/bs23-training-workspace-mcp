import type { PrismaService } from '../../prisma/prisma.service.js';
import { ownerData, type AuthRole } from './account.js';

/**
 * The bell notice that goes with an account change (E01 SRS FR-14): the account was created, the password was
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

/** Use with the transaction client: `recordAccountNotice(tx, {...})`. */
export async function recordAccountNotice(db: Db, notice: AccountNotice): Promise<void> {
    await db.notification.create({
        data: {
            workspaceId: notice.workspaceId,
            ...ownerData(notice.account.role, notice.account.id),
            category: notice.notification.category,
            title: notice.notification.title,
            message: notice.notification.message,
            link: notice.notification.link ?? null,
        },
    });
}

export const SECURITY_CATEGORY = 'Account security';
