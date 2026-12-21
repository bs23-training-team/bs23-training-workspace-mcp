import { createHash } from 'node:crypto';

import { Logger, UnauthorizedException } from '@nestjs/common';

import {
    PASSWORD,
    decodePayload,
    endRefreshGrace,
    makeHarness,
    seedAccounts,
    type Harness,
} from '../../../test/support/identity-harness.js';
import { REFRESH_GRACE_MS } from './identity.service.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function captureLogs() {
    const lines: string[] = [];
    const record = (message: unknown) => {
        lines.push(String(message));
    };
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(record);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(record);
    return lines;
}

afterEach(() => {
    vi.restoreAllMocks();
});

async function signedIn(extraDevice = false) {
    const h = await makeHarness({ IDENTITY_EXPOSE_DEV_TOKENS: 'true' });
    await seedAccounts(h);
    const first = await h.service.login({ identifier: 'BS23001', password: PASSWORD });
    const other = extraDevice ? await h.service.login({ identifier: 'BS23001', password: PASSWORD }) : undefined;
    return { h, first, other };
}

const sessionOf = (h: Harness, token: string) =>
    h.db.rows('session').find((row) => row.id === decodePayload(token).sid)!;
const live = (h: Harness) => h.db.rows('session').filter((row) => !row.endedAt).length;
const refused = (h: Harness, token: string) => expect(h.service.refresh(token)).rejects.toThrow(UnauthorizedException);

describe('refresh grace: a lost response does not sign the person out', () => {
    it('the grace window is 30 seconds', () => {
        expect(REFRESH_GRACE_MS).toBe(30_000);
    });

    it('stores only hashes: the previous hash and the rotation time, never a token', async () => {
        const { h, first } = await signedIn();
        const second = await h.service.refresh(first.refreshToken);

        const row = sessionOf(h, first.refreshToken);
        expect(row.previousRefreshHash).toBe(sha256(first.refreshToken));
        expect(row.tokenHash).toBe(sha256(second.refreshToken));
        expect(row.refreshRotatedAt).toBeInstanceOf(Date);
        const stored = JSON.stringify(h.db.rows('session'));
        expect(stored).not.toContain(first.refreshToken);
        expect(stored).not.toContain(second.refreshToken);
    });

    it('a new session has no previous hash yet', async () => {
        const { h } = await signedIn();
        expect(h.db.rows('session')[0]).toMatchObject({ previousRefreshHash: null, refreshRotatedAt: null });
    });

    it('lost response: the previous token inside the window gets a NEW pair and ends nothing', async () => {
        const { h, first, other } = await signedIn(true);
        const lines = captureLogs();
        await h.service.refresh(first.refreshToken); // answered, but the browser never got it

        const retry = await h.service.refresh(first.refreshToken);

        expect(retry.refreshToken).not.toBe(first.refreshToken);
        expect(live(h)).toBe(2);
        expect((await h.service.refresh(retry.refreshToken)).message).toBe('Token refreshed.');
        expect((await h.service.refresh(other!.refreshToken)).message).toBe('Token refreshed.');
        const line = lines.find((entry) => entry.includes('refresh_grace_used'));
        expect(line).toMatch(/^security_event=refresh_grace_used account=BS23001 session=\S+ age_ms=\d+$/);
        expect(lines.join('\n')).not.toContain('refresh_reuse_detected');
    });

    it('the previous token is accepted up to the end of the window and refused after it', async () => {
        for (const [ageMs, accepted] of [[REFRESH_GRACE_MS - 1_000, true], [REFRESH_GRACE_MS + 1_000, false]] as const) {
            const { h, first, other } = await signedIn(true);
            await h.service.refresh(first.refreshToken);
            endRefreshGrace(h.db, ageMs);

            if (accepted) {
                await expect(h.service.refresh(first.refreshToken)).resolves.toBeDefined();
                expect(live(h)).toBe(2);
            } else {
                await refused(h, first.refreshToken);
                expect(live(h)).toBe(0); // a replay after the window: every session of the account ends
                await refused(h, other!.refreshToken);
            }
        }
    });

    it('a replay after the window logs the reason and the session age, and nothing secret', async () => {
        const { h, first } = await signedIn();
        const lines = captureLogs();
        const second = await h.service.refresh(first.refreshToken);
        endRefreshGrace(h.db);

        await refused(h, first.refreshToken);

        const line = lines.find((entry) => entry.includes('refresh_reuse_detected'));
        expect(line).toMatch(/reason=grace_expired account=BS23001 session=\S+ session_age_seconds=\d+/);
        const text = lines.join('\n');
        for (const secret of [first.refreshToken, second.refreshToken, sha256(first.refreshToken), sha256(second.refreshToken), '@']) {
            expect(text).not.toContain(secret);
        }
    });

    it('a token older than the previous one is a replay, even inside the window', async () => {
        const { h, first, other } = await signedIn(true);
        const lines = captureLogs();
        const second = await h.service.refresh(first.refreshToken);
        await h.service.refresh(second.refreshToken); // current T3, previous T2, T1 is older

        await refused(h, first.refreshToken);

        expect(live(h)).toBe(0);
        await refused(h, other!.refreshToken);
        expect(lines.find((entry) => entry.includes('refresh_reuse_detected'))).toMatch(/reason=hash_mismatch/);
    });

    it('a replay never touches another account', async () => {
        const { h, first } = await signedIn();
        const pm = await h.service.login({ identifier: 'pm001@bs23.test', password: PASSWORD });
        await h.service.refresh(first.refreshToken);
        endRefreshGrace(h.db);

        await refused(h, first.refreshToken);

        expect(sessionOf(h, pm.refreshToken).endedAt).toBeNull();
    });
});

describe('refresh grace: two identical requests at the same time', () => {
    // A and B both present T1. A rotates T1 to T2 (previous T1). B misses its swap, reads the session again, sees T1 as the
    // previous token inside the window and rotates T2 to T3 (previous T2). The browser keeps the cookie of whichever answer
    // it processes last: T2 (A) or T3 (B). Both must still work: T3 is current, T2 is the previous token.
    it('both succeed, nothing ends, and the cookie of either answer works afterwards', async () => {
        for (const keep of ['A', 'B'] as const) {
            const { h, first, other } = await signedIn(true);
            const lines = captureLogs();

            const [a, b] = await Promise.all([h.service.refresh(first.refreshToken), h.service.refresh(first.refreshToken)]);

            expect(a.refreshToken).not.toBe(b.refreshToken);
            expect(live(h)).toBe(2);
            expect(lines.filter((entry) => entry.includes('refresh_grace_used'))).toHaveLength(1);
            expect(lines.join('\n')).not.toContain('refresh_reuse_detected');

            const kept = keep === 'A' ? a : b;
            await expect(h.service.refresh(kept.refreshToken)).resolves.toBeDefined();
            expect(sessionOf(h, other!.refreshToken).endedAt).toBeNull();
            vi.restoreAllMocks();
        }
    });

    it('three identical requests at once never end a session either', async () => {
        const { h, first } = await signedIn(true);

        const results = await Promise.allSettled([
            h.service.refresh(first.refreshToken),
            h.service.refresh(first.refreshToken),
            h.service.refresh(first.refreshToken),
        ]);

        expect(results.filter((result) => result.status === 'fulfilled').length).toBeGreaterThanOrEqual(2);
        expect(live(h)).toBe(2);
    });

    it('gives up with a plain 401 that ends nothing when every swap loses', async () => {
        const { h, first } = await signedIn(true);
        const lines = captureLogs();
        const session = h.db.session as unknown as { updateMany: (...args: unknown[]) => Promise<unknown> };
        session.updateMany = async () => ({ count: 0 });

        await refused(h, first.refreshToken);

        expect(live(h)).toBe(2);
        expect(lines.find((entry) => entry.includes('refresh_rejected'))).toMatch(/reason=contention/);
    });
});

describe('refresh grace never revives a session that ended', () => {
    async function lostResponse() {
        const { h, first, other } = await signedIn(true);
        await h.service.refresh(first.refreshToken); // the previous token is now `first`
        return { h, first, other: other! };
    }
    const sid = (token: string) => decodePayload(token).sid as string;

    it('logout', async () => {
        const { h, first, other } = await lostResponse();
        await h.service.logout(sid(first.refreshToken));

        await refused(h, first.refreshToken);

        expect(sessionOf(h, other.refreshToken).endedAt).toBeNull();
    });

    it('revoking the session from another device', async () => {
        const { h, first, other } = await lostResponse();
        await h.service.revokeSession('USER', 'BS23001', sessionOf(h, first.refreshToken).workspaceId, sid(first.refreshToken));

        await refused(h, first.refreshToken);

        expect(sessionOf(h, other.refreshToken).endedAt).toBeNull();
    });

    it('a session that expired', async () => {
        const { h, first, other } = await lostResponse();
        sessionOf(h, first.refreshToken).expiresAt = new Date(Date.now() - 1_000);

        await refused(h, first.refreshToken);

        expect(sessionOf(h, other.refreshToken).endedAt).toBeNull();
    });

    it('a password change (the other sessions end, the changing one keeps working)', async () => {
        const { h, first, other } = await lostResponse();
        const row = sessionOf(h, first.refreshToken);

        await h.service.changePassword('USER', 'BS23001', row.workspaceId, sid(other.refreshToken), {
            currentPassword: PASSWORD,
            newPassword: 'Br4nd-new-pass!',
            confirmPassword: 'Br4nd-new-pass!',
        });

        await refused(h, first.refreshToken);
        expect(sessionOf(h, other.refreshToken).endedAt).toBeNull();
    });

    it('an emailed password reset', async () => {
        const { h, first, other } = await lostResponse();
        const { resetToken } = (await h.service.forgotPassword({ workEmail: 'bs23001@bs23.test' })) as { resetToken: string };
        await h.service.resetPassword({ token: resetToken, newPassword: 'Br4nd-new-pass!', confirmPassword: 'Br4nd-new-pass!' });

        await refused(h, first.refreshToken);
        await refused(h, other.refreshToken);
    });

    it('a PM reset', async () => {
        const { h, first, other } = await lostResponse();
        const pm = h.db.rows('pm')[0];
        await h.provisioning.resetTraineePassword({ sub: pm.pmId, role: 'PM', workspaceId: pm.workspaceId }, 'BS23001');

        await refused(h, first.refreshToken);
        await refused(h, other.refreshToken);
    });

    it('an archived account', async () => {
        const { h, first } = await lostResponse();
        h.db.rows('user')[0].archivedAt = new Date();

        await refused(h, first.refreshToken);

        expect(sessionOf(h, first.refreshToken).endedAt).toBeTruthy();
    });

    it('a departed account', async () => {
        const { h, first } = await lostResponse();
        h.db.rows('user')[0].departureDate = new Date(Date.now() - 2 * 86_400_000);

        await refused(h, first.refreshToken);

        expect(sessionOf(h, first.refreshToken).endedAt).toBeTruthy();
    });
});
