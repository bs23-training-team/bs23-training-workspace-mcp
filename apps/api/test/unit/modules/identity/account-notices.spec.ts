import { recordAccountNotice, type AccountNotice } from '../../../../src/modules/identity/account-notices.js';

type Created = { data: Record<string, unknown> };

// A minimal stand-in for the Prisma transaction client: it only records what recordAccountNotice writes.
// (The transactional behaviour itself is covered in identity-recovery.spec.ts and account-provisioning.spec.ts.)
function recorder() {
    const notifications: Created[] = [];
    const db = { notification: { create: async (args: Created) => void notifications.push(args) } };
    return { db: db as unknown as Parameters<typeof recordAccountNotice>[0], notifications };
}

const base: AccountNotice = {
    workspaceId: 'ws-1',
    account: { role: 'USER', id: 'BS23001' },
    notification: { category: 'Account security', title: 't', message: 'm', link: '/change-password' },
};

describe('account notice (FR-14)', () => {
    it('writes one notification for the right workspace and trainee', async () => {
        const r = recorder();
        await recordAccountNotice(r.db, base);
        expect(r.notifications).toHaveLength(1);
        expect(r.notifications[0].data).toMatchObject({
            workspaceId: 'ws-1',
            userId: 'BS23001',
            category: 'Account security',
            title: 't',
            message: 'm',
            link: '/change-password',
        });
        expect('pmId' in r.notifications[0].data).toBe(false);
    });

    it('writes a PM notice to the PM, with no link when none is given', async () => {
        const r = recorder();
        await recordAccountNotice(r.db, {
            workspaceId: 'ws-1',
            account: { role: 'PM', id: 'PM002' },
            notification: { category: 'Account security', title: 't', message: 'm' },
        });
        expect(r.notifications[0].data).toMatchObject({ workspaceId: 'ws-1', pmId: 'PM002', link: null });
        expect('userId' in r.notifications[0].data).toBe(false);
    });
});
