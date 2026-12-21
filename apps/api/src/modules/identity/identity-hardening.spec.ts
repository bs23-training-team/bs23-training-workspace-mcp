import { Logger, UnauthorizedException } from '@nestjs/common';

import {
    PASSWORD,
    makeHarness,
    seedAccounts,
    type Harness,
} from '../../../test/support/identity-harness.js';

/** Collects what the identity code logs (warn and log level), as plain text. */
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

/** Runs `action` once, right before the next call of `table.method`, to build a race. */
function beforeNextCall(
    db: Harness['db'],
    table: 'session' | 'credential' | 'user',
    method: 'updateMany' | 'create',
    action: () => void,
) {
    const delegate = db[table] as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const original = delegate[method].bind(delegate);
    let done = false;
    delegate[method] = async (...args: unknown[]) => {
        if (!done) {
            done = true;
            action();
        }
        return original(...args);
    };
}

describe('R1: refresh tells a lost race from token reuse', () => {
    async function twoSessions() {
        const h = await makeHarness();
        await seedAccounts(h);
        const first = await h.service.login({ identifier: 'BS23001', password: PASSWORD });
        const second = await h.service.login({ identifier: 'BS23001', password: PASSWORD });
        return { h, first, second };
    }

    it('keeps the account other sessions when the session was ended while refreshing', async () => {
        const { h, first, second } = await twoSessions();
        const lines = captureLogs();
        const [row, other] = h.db.rows('session');

        beforeNextCall(h.db, 'session', 'updateMany', () => {
            row.endedAt = new Date();
        });

        await expect(h.service.refresh(first.refreshToken)).rejects.toThrow(UnauthorizedException);

        expect(other.endedAt).toBeNull();
        await expect(h.service.refresh(second.refreshToken)).resolves.toBeDefined();
        const text = lines.join('\n');
        expect(text).toContain('reason=session_ended');
        expect(text).not.toContain('refresh_reuse_detected');
    });

    it('ends every session when the session is still active but the token is an old one', async () => {
        const { h, first } = await twoSessions();
        const lines = captureLogs();

        await h.service.refresh(first.refreshToken);
        await expect(h.service.refresh(first.refreshToken)).rejects.toThrow(UnauthorizedException);

        expect(h.db.rows('session').every((row) => row.endedAt)).toBe(true);
        const line = lines.find((entry) => entry.includes('refresh_reuse_detected'));
        expect(line).toMatch(/reason=hash_mismatch/);
        expect(line).toMatch(/session_age_seconds=\d+/);
    });

    it('never logs a token, a hash or an email', async () => {
        const { h, first } = await twoSessions();
        const lines = captureLogs();

        await h.service.refresh(first.refreshToken);
        await expect(h.service.refresh(first.refreshToken)).rejects.toThrow();

        const text = lines.join('\n');
        expect(text).not.toContain(first.refreshToken);
        expect(text).not.toContain(h.db.rows('session')[0].tokenHash);
        expect(text).not.toContain('@');
    });
});

describe('R3: forgot-password does not wait for the mail provider', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    it('answers before a slow provider has finished, and still sends the mail', async () => {
        const h = await makeHarness();
        await seedAccounts(h);
        let finish!: (value: { delivered: boolean; transport: 'brevo' }) => void;
        h.mail.send.mockImplementationOnce(
            () => new Promise((resolve) => { finish = resolve as typeof finish; }) as never,
        );

        const timedOut = Symbol('timed out');
        const outcome = await Promise.race([
            h.service.forgotPassword({ workEmail: 'bs23001@bs23.test' }),
            new Promise((resolve) => setTimeout(() => resolve(timedOut), 300)),
        ]);

        expect(outcome).not.toBe(timedOut);
        expect(outcome).toEqual({ message: 'If the account exists, a password reset link will be sent.' });
        expect(h.mail.send).toHaveBeenCalledTimes(1);
        finish({ delivered: true, transport: 'brevo' });
        await settle();
    });

    it('keeps the same answer when the provider throws after the answer', async () => {
        const h = await makeHarness();
        await seedAccounts(h);
        h.mail.send.mockImplementationOnce(async () => {
            await settle();
            throw new Error('provider down');
        });
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);

        try {
            const result = await h.service.forgotPassword({ workEmail: 'bs23001@bs23.test' });
            expect(result.message).toContain('If the account exists');
            await settle();
            await settle();
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });

    it('still gives the same answer for an unknown email and sends nothing', async () => {
        const h = await makeHarness();
        await seedAccounts(h);

        const result = await h.service.forgotPassword({ workEmail: 'nobody@bs23.test' });

        expect(result).toEqual({ message: 'If the account exists, a password reset link will be sent.' });
        expect(h.mail.send).not.toHaveBeenCalled();
    });
});

describe('R6: one log line per reset mail attempt', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    async function request(h: Harness, email = 'bs23001@bs23.test') {
        const result = await h.service.forgotPassword({ workEmail: email });
        await settle();
        return result;
    }

    it('logs delivered=true with the provider name when the mail was accepted', async () => {
        const h = await makeHarness();
        await seedAccounts(h);
        const lines = captureLogs();
        h.mail.send.mockResolvedValueOnce({ delivered: true, transport: 'brevo' as never });

        await request(h);

        expect(lines).toContain(
            'security_event=password_reset_mail account=BS23001 delivered=true transport=brevo',
        );
    });

    it('logs delivered=false when the provider did not deliver', async () => {
        const h = await makeHarness();
        await seedAccounts(h);
        const lines = captureLogs();

        await request(h);

        expect(lines).toContain(
            'security_event=password_reset_mail account=BS23001 delivered=false transport=console',
        );
    });

    it('logs reason=exception when send throws', async () => {
        const h = await makeHarness();
        await seedAccounts(h);
        const lines = captureLogs();
        h.mail.send.mockRejectedValueOnce(new Error('boom to=bs23001@bs23.test'));

        await request(h);

        expect(lines).toContain(
            'security_event=password_reset_mail account=BS23001 delivered=false reason=exception',
        );
    });

    it('never logs the address, the token or the link, and logs nothing for an unknown email', async () => {
        const h = await makeHarness({ IDENTITY_EXPOSE_DEV_TOKENS: 'true' });
        await seedAccounts(h);
        const lines = captureLogs();

        const known = await request(h);
        const token = (known as { resetToken?: string }).resetToken as string;
        await request(h, 'nobody@bs23.test');

        const text = lines.join('\n');
        expect(token).toBeTruthy();
        expect(text).not.toContain(token);
        expect(text).not.toContain('bs23001@bs23.test');
        expect(text).not.toContain('reset-password');
        expect(lines.filter((line) => line.includes('password_reset_mail'))).toHaveLength(1);
    });
});

describe('R4: a login cannot outlive a password change that happened while it ran', () => {
    /** Runs `between` right after the password was verified, before the session is created. */
    function afterPasswordCheck(h: Harness, between: () => Promise<void>) {
        const real = h.service.verifyPassword.bind(h.service);
        let done = false;
        vi.spyOn(h.service, 'verifyPassword').mockImplementation(async (password, hash) => {
            const ok = await real(password, hash);
            if (ok && !done) {
                done = true;
                await between();
            }
            return ok;
        });
    }

    it('refuses with the same 401 when a PM reset the password in between', async () => {
        const h = await makeHarness();
        const { pm } = await seedAccounts(h);
        afterPasswordCheck(h, async () => {
            await h.provisioning.resetTraineePassword(
                { sub: pm.pmId, role: 'PM', workspaceId: pm.workspaceId },
                'BS23001',
            );
        });

        await expect(
            h.service.login({ identifier: 'BS23001', password: PASSWORD }),
        ).rejects.toThrow('Invalid credentials.');

        expect(h.db.rows('session').filter((row) => !row.endedAt)).toHaveLength(0);
    });

    it('refuses when the emailed link reset the password in between', async () => {
        const h = await makeHarness({ IDENTITY_EXPOSE_DEV_TOKENS: 'true' });
        await seedAccounts(h);
        const { resetToken } = (await h.service.forgotPassword({ workEmail: 'bs23001@bs23.test' })) as {
            resetToken: string;
        };
        afterPasswordCheck(h, async () => {
            await h.service.resetPassword({
                token: resetToken,
                newPassword: 'Br4nd-new-pass!',
                confirmPassword: 'Br4nd-new-pass!',
            });
        });

        await expect(
            h.service.login({ identifier: 'BS23001', password: PASSWORD }),
        ).rejects.toThrow('Invalid credentials.');

        expect(h.db.rows('session').filter((row) => !row.endedAt)).toHaveLength(0);
    });

    it('still signs in normally when nothing changed', async () => {
        const h = await makeHarness();
        await seedAccounts(h);

        const result = await h.service.login({ identifier: 'BS23001', password: PASSWORD });

        expect(result.user.id).toBe('BS23001');
        expect(h.db.rows('session').filter((row) => !row.endedAt)).toHaveLength(1);
    });
});
