import { ConfigService } from '@nestjs/config';
import { Logger, UnauthorizedException, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { FakeRateLimitPrisma } from '../../../support/fake-rate-limit-prisma.js';
import { configureApp } from '../../../../src/config/configure-app.js';
import { AccountProvisioningService } from '../../../../src/modules/identity/account-provisioning.service.js';
import { IdentityController } from '../../../../src/modules/identity/identity.controller.js';
import { IdentityService } from '../../../../src/modules/identity/identity.service.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { NoStoreGuard } from '../../../../src/modules/identity/guards/no-store.guard.js';
import { RateLimitGuard } from '../../../../src/modules/identity/guards/rate-limit.guard.js';
import { AuthRateLimitStore } from '../../../../src/modules/identity/rate-limit.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';

import {
    PASSWORD,
    endRefreshGrace,
    makeHarness,
    seedAccounts,
    type Harness,
} from '../../../support/identity-harness.js';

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
        endRefreshGrace(h.db);
        await expect(h.service.refresh(first.refreshToken)).rejects.toThrow(UnauthorizedException);

        expect(h.db.rows('session').every((row) => row.endedAt)).toBe(true);
        const line = lines.find((entry) => entry.includes('refresh_reuse_detected'));
        expect(line).toMatch(/reason=grace_expired/);
        expect(line).toMatch(/session_age_seconds=\d+/);
    });

    it('never logs a token, a hash or an email', async () => {
        const { h, first } = await twoSessions();
        const lines = captureLogs();

        await h.service.refresh(first.refreshToken);
        endRefreshGrace(h.db);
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

describe('R7: the PM reset route is never cacheable, whatever the status', () => {
    let app: INestApplication;
    let h: Harness;

    beforeAll(async () => {
        h = await makeHarness({ AUTH_RATE_LIMIT_ACCOUNT_PASSWORD_RESET_MAX: '3' });
        await seedAccounts(h);
        const moduleRef = await Test.createTestingModule({
            controllers: [IdentityController],
            providers: [
                { provide: IdentityService, useValue: h.service },
                { provide: AccountProvisioningService, useValue: h.provisioning },
                { provide: JwtService, useValue: h.jwt },
                { provide: ConfigService, useValue: h.config },
                { provide: PrismaService, useValue: h.db },
                JwtAuthGuard,
                RolesGuard,
                { provide: AuthRateLimitStore, useValue: new AuthRateLimitStore(new FakeRateLimitPrisma().asPrisma()) },
                RateLimitGuard,
                NoStoreGuard,
            ],
        }).compile();
        app = moduleRef.createNestApplication();
        configureApp(app);
        (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set('trust proxy', true);
        await app.init();
    });
    afterAll(async () => {
        await app.close();
    });

    const reset = (ip: string, token?: string) => {
        let req = request(app.getHttpServer())
            .post('/auth/accounts/trainees/BS23001/reset-password')
            .set('X-Forwarded-For', ip);
        if (token) req = req.set('Authorization', `Bearer ${token}`);
        return req;
    };
    const signIn = async (identifier: string, ip: string) =>
        (await request(app.getHttpServer()).post('/auth/login').set('X-Forwarded-For', ip).send({ identifier, password: PASSWORD }))
            .body.accessToken as string;

    it('sends Cache-Control: no-store on 401, 403, 200 and 429', async () => {
        const pmToken = await signIn('pm001@bs23.test', '10.9.0.1');
        const traineeToken = await signIn('BS23001', '10.9.0.2');

        const unauthenticated = await reset('10.9.1.1');
        expect(unauthenticated.status).toBe(401);
        expect(unauthenticated.headers['cache-control']).toBe('no-store');

        const forbidden = await reset('10.9.1.2', traineeToken);
        expect(forbidden.status).toBe(403);
        expect(forbidden.headers['cache-control']).toBe('no-store');

        const ok = await reset('10.9.1.3', pmToken);
        expect(ok.status).toBe(200);
        expect(ok.headers['cache-control']).toBe('no-store');

        const limitedIp = '10.9.1.4';
        const tokenForLimit = await signIn('pm001@bs23.test', '10.9.0.3');
        const statuses: number[] = [];
        let last = await reset(limitedIp, tokenForLimit);
        statuses.push(last.status);
        for (let i = 0; i < 3; i++) {
            last = await reset(limitedIp, tokenForLimit);
            statuses.push(last.status);
        }
        expect(statuses.at(-1)).toBe(429);
        expect(last.headers['cache-control']).toBe('no-store');
    });
});

describe('R9: an emailed link does not work for an account that cannot sign in', () => {
    async function requestLink(h: Harness) {
        const result = (await h.service.forgotPassword({ workEmail: 'bs23001@bs23.test' })) as {
            resetToken: string;
        };
        return result.resetToken;
    }
    const attempt = (h: Harness, token: string) =>
        h.service.resetPassword({ token, newPassword: 'Br4nd-new-pass!', confirmPassword: 'Br4nd-new-pass!' });

    it.each([
        ['archived', (row: Record<string, unknown>) => { row.archivedAt = new Date(); }],
        ['departed', (row: Record<string, unknown>) => { row.departureDate = new Date(Date.now() - 2 * 86_400_000); }],
    ])('refuses with the generic error for an %s user and spends the link', async (_label, change) => {
        const h = await makeHarness({ IDENTITY_EXPOSE_DEV_TOKENS: 'true' });
        await seedAccounts(h);
        const token = await requestLink(h);
        const hashBefore = h.db.rows('credential').find((row) => row.userId === 'BS23001')!.passwordHash;
        change(h.db.rows('user')[0]);

        await expect(attempt(h, token)).rejects.toThrow('Invalid or already used reset token.');

        expect(h.db.rows('authToken').every((row) => row.usedAt)).toBe(true);
        expect(h.db.rows('credential').find((row) => row.userId === 'BS23001')!.passwordHash).toBe(hashBefore);
        expect(h.db.rows('notification').filter((row) => row.title === 'Password reset')).toHaveLength(0);
        await expect(attempt(h, token)).rejects.toThrow('Invalid or already used reset token.');
    });

    it('refuses when the account is gone', async () => {
        const h = await makeHarness({ IDENTITY_EXPOSE_DEV_TOKENS: 'true' });
        await seedAccounts(h);
        const token = await requestLink(h);
        h.db.rows('user').splice(0, 1);

        await expect(attempt(h, token)).rejects.toThrow('Invalid or already used reset token.');
        expect(h.db.rows('authToken').every((row) => row.usedAt)).toBe(true);
    });

    it('still resets an active account', async () => {
        const h = await makeHarness({ IDENTITY_EXPOSE_DEV_TOKENS: 'true' });
        await seedAccounts(h);
        const token = await requestLink(h);

        await expect(attempt(h, token)).resolves.toEqual({ message: 'Password reset successfully.' });
    });
});

describe('R10: a password change never undoes a reset that happened meanwhile', () => {
    it('answers 409 and keeps the PM temporary password when a reset finished during the change', async () => {
        const h = await makeHarness();
        const { pm } = await seedAccounts(h);
        const login = await h.service.login({ identifier: 'BS23001', password: PASSWORD });
        const sid = h.db.rows('session')[0].id as string;
        const real = h.service.verifyPassword.bind(h.service);
        let done = false;
        vi.spyOn(h.service, 'verifyPassword').mockImplementation(async (password, hash) => {
            const ok = await real(password, hash);
            if (ok && !done) {
                done = true;
                await h.provisioning.resetTraineePassword(
                    { sub: pm.pmId, role: 'PM', workspaceId: pm.workspaceId },
                    'BS23001',
                );
            }
            return ok;
        });
        const resetHash = () => h.db.rows('credential').find((row) => row.userId === 'BS23001')!.passwordHash;

        await expect(
            h.service.changePassword('USER', 'BS23001', login.user.workspaceId, sid, {
                currentPassword: PASSWORD,
                newPassword: 'Br4nd-new-pass!',
                confirmPassword: 'Br4nd-new-pass!',
            }),
        ).rejects.toMatchObject({
            status: 409,
            message: 'Your password was changed meanwhile. Sign in again.',
        });

        const afterConflict = resetHash();
        expect(await h.service.verifyPassword('Br4nd-new-pass!', afterConflict)).toBe(false);
        expect(h.db.rows('user')[0].mustChangePassword).toBe(true);
        expect(h.db.rows('notification').filter((row) => row.title === 'Password changed')).toHaveLength(0);
    });

    it('a successful change spends the unused reset links of the account', async () => {
        const h = await makeHarness({ IDENTITY_EXPOSE_DEV_TOKENS: 'true' });
        const { user } = await seedAccounts(h);
        const { resetToken } = (await h.service.forgotPassword({ workEmail: 'bs23001@bs23.test' })) as {
            resetToken: string;
        };
        const login = await h.service.login({ identifier: 'BS23001', password: PASSWORD });
        const sid = h.db.rows('session')[0].id as string;

        await h.service.changePassword('USER', 'BS23001', user.workspaceId, sid, {
            currentPassword: PASSWORD,
            newPassword: 'Br4nd-new-pass!',
            confirmPassword: 'Br4nd-new-pass!',
        });

        expect(login.user.id).toBe('BS23001');
        await expect(
            h.service.resetPassword({ token: resetToken, newPassword: 'An0ther-pass!!', confirmPassword: 'An0ther-pass!!' }),
        ).rejects.toThrow('Invalid or already used reset token.');
    });

    it('a normal change still works', async () => {
        const h = await makeHarness();
        const { user } = await seedAccounts(h);
        await h.service.login({ identifier: 'BS23001', password: PASSWORD });
        const sid = h.db.rows('session')[0].id as string;

        await expect(
            h.service.changePassword('USER', 'BS23001', user.workspaceId, sid, {
                currentPassword: PASSWORD,
                newPassword: 'Br4nd-new-pass!',
                confirmPassword: 'Br4nd-new-pass!',
            }),
        ).resolves.toEqual({ message: 'Password changed successfully.' });
    });
});

describe('R11: two resets of the same trainee do not run at once', () => {
    const actor = (pm: Record<string, any>) => ({
        sub: pm.pmId as string,
        role: 'PM' as const,
        workspaceId: pm.workspaceId as string,
    });

    it('answers the second request 409 while the first is running, and the first one wins', async () => {
        const h = await makeHarness();
        const { pm } = await seedAccounts(h);

        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        // Resolved when the first reset holds its lock: the lock is taken before the credential is written, so the first write is the signal.
        let holdsLock!: () => void;
        const firstHoldsLock = new Promise<void>((resolve) => { holdsLock = resolve; });
        const credential = h.db.credential as unknown as { upsert: (...args: unknown[]) => Promise<unknown> };
        const original = credential.upsert.bind(credential);
        let first = true;
        credential.upsert = async (...args: unknown[]) => {
            if (first) {
                first = false;
                holdsLock();
                await gate;
            }
            return original(...args);
        };

        const one = h.provisioning.resetTraineePassword(actor(pm), 'BS23001');
        // Wait until the first reset holds its lock (no fixed delay). If it ends first, the test fails at once instead of waiting for a timeout.
        await Promise.race([
            firstHoldsLock,
            one.then(() => { throw new Error('The first reset ended before it held its lock.'); }),
        ]);

        await expect(h.provisioning.resetTraineePassword(actor(pm), 'BS23001')).rejects.toMatchObject({
            status: 409,
            message: 'A reset for this trainee is already in progress.',
        });

        release();
        const { temporaryPassword } = await one;

        const stored = h.db.rows('credential').find((row) => row.userId === 'BS23001')!.passwordHash;
        expect(await h.service.verifyPassword(temporaryPassword, stored)).toBe(true);
        expect(h.db.rows('notification').filter((row) => row.title === 'Your PM reset your password')).toHaveLength(1);
    });

    it('sequential resets both work and the lock is released after each', async () => {
        const h = await makeHarness();
        const { pm } = await seedAccounts(h);

        const first = await h.provisioning.resetTraineePassword(actor(pm), 'BS23001');
        const second = await h.provisioning.resetTraineePassword(actor(pm), 'BS23001');

        const stored = h.db.rows('credential').find((row) => row.userId === 'BS23001')!.passwordHash;
        expect(await h.service.verifyPassword(second.temporaryPassword, stored)).toBe(true);
        expect(await h.service.verifyPassword(first.temporaryPassword, stored)).toBe(false);
    });

    it('does not block a reset of a different trainee', async () => {
        const h = await makeHarness();
        const { pm, workspace } = await seedAccounts(h);
        h.db.addUser(h.passwordHash, { userId: 'BS23002', email: 'bs23002@bs23.test', workspaceId: workspace.id });

        await expect(
            Promise.all([
                h.provisioning.resetTraineePassword(actor(pm), 'BS23001'),
                h.provisioning.resetTraineePassword(actor(pm), 'BS23002'),
            ]),
        ).resolves.toHaveLength(2);
    });
});

describe('R12: the trainee gets an email notice after a PM reset', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    it('sends a notice without the password or any link, and logs the same line with kind=pm_reset_notice', async () => {
        const h = await makeHarness();
        const { pm } = await seedAccounts(h);
        const lines = captureLogs();

        const { temporaryPassword } = await h.provisioning.resetTraineePassword(
            { sub: pm.pmId, role: 'PM', workspaceId: pm.workspaceId },
            'BS23001',
        );
        await settle();

        expect(h.mail.send).toHaveBeenCalledTimes(1);
        const message = h.mail.send.mock.calls[0][0];
        expect(message.to).toBe('bs23001@bs23.test');
        expect(message.text).toMatch(/Your PM reset your password on \d{4}-\d{2}-\d{2}\. If you did not expect this, contact your PM\./);
        expect(message.text).not.toContain(temporaryPassword);
        expect(message.text).not.toMatch(/https?:|token/i);
        expect(lines).toContain(
            'security_event=password_reset_mail account=BS23001 delivered=false transport=console kind=pm_reset_notice',
        );
        expect(lines.join('\n')).not.toContain('bs23001@bs23.test');
    });

    it('does nothing when mail is disabled', async () => {
        const h = await makeHarness();
        const { pm } = await seedAccounts(h);
        h.mail.isEnabled.mockReturnValue(false);

        await h.provisioning.resetTraineePassword({ sub: pm.pmId, role: 'PM', workspaceId: pm.workspaceId }, 'BS23001');
        await settle();

        expect(h.mail.send).not.toHaveBeenCalled();
    });

    it('a failing provider neither changes the answer nor leaks; it logs reason=exception', async () => {
        const h = await makeHarness();
        const { pm } = await seedAccounts(h);
        const lines = captureLogs();
        h.mail.send.mockRejectedValueOnce(new Error('down'));

        const result = await h.provisioning.resetTraineePassword(
            { sub: pm.pmId, role: 'PM', workspaceId: pm.workspaceId },
            'BS23001',
        );
        await settle();

        expect(result.temporaryPassword).toBeTruthy();
        expect(lines).toContain(
            'security_event=password_reset_mail account=BS23001 delivered=false reason=exception kind=pm_reset_notice',
        );
    });
});

describe('R15: an email shared by more than one account is logged with ids only', () => {
    it('forgot-password: warns with both ids, no email, and still sends nothing', async () => {
        const h = await makeHarness();
        h.db.enforceEmailTriggers = false;
        const { workspace } = await seedAccounts(h);
        h.db.addUser(h.passwordHash, { userId: 'BS23002', email: 'pm001@bs23.test', workspaceId: workspace.id });
        const lines = captureLogs();

        const result = await h.service.forgotPassword({ workEmail: 'PM001@bs23.test' });

        expect(result.message).toContain('If the account exists');
        expect(h.mail.send).not.toHaveBeenCalled();
        const line = lines.find((entry) => entry.includes('Password reset skipped'));
        expect(line).toMatch(/accounts=(PM001,BS23002|BS23002,PM001)$/);
        expect(line).not.toContain('@');
    });

    it('login: warns with both PM ids, no email, and refuses with the generic 401', async () => {
        const h = await makeHarness();
        h.db.enforceEmailTriggers = false;
        const { workspace } = await seedAccounts(h);
        const other = h.db.addWorkspace({ slug: 'second' });
        h.db.addPm(h.passwordHash, { pmId: 'PM002', email: 'pm001@bs23.test', workspaceId: other.id });
        expect(workspace.id).not.toBe(other.id);
        const lines = captureLogs();

        await expect(
            h.service.login({ identifier: 'pm001@bs23.test', password: PASSWORD }),
        ).rejects.toThrow('Invalid credentials.');

        const line = lines.find((entry) => entry.includes('Sign-in refused'));
        expect(line).toMatch(/accounts=PM001,PM002$/);
        expect(line).not.toContain('@');
    });
});
