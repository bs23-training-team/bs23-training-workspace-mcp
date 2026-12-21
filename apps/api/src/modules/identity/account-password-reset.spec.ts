import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';

import { PASSWORD, makeHarness, seedAccounts } from '../../../test/support/identity-harness.js';
import { generateTemporaryPassword, passwordProblem } from './provisioning.js';
import { verifyPassword } from './password.js';

const actorOf = (pm: Record<string, any>) => ({ sub: pm.pmId as string, role: 'PM' as const, workspaceId: pm.workspaceId as string });

async function setup() {
    const h = await makeHarness({ IDENTITY_EXPOSE_DEV_TOKENS: 'true' });
    const seeded = await seedAccounts(h);
    return { h, ...seeded, actor: actorOf(seeded.pm) };
}

describe('generateTemporaryPassword', () => {
    it('is at least 12 characters, passes passwordProblem, has no ambiguous character and mixes letters and digits', () => {
        for (let i = 0; i < 300; i += 1) {
            const password = generateTemporaryPassword();
            expect(password.length).toBeGreaterThanOrEqual(12);
            expect(passwordProblem(password)).toBeNull();
            expect(password).not.toMatch(/[0O1lIoi]/);
            expect(password).toMatch(/[A-Z]/);
            expect(password).toMatch(/[a-z]/);
            expect(password).toMatch(/[2-9]/);
        }
    });

    it('never goes below 12 characters, and two passwords differ', () => {
        expect(generateTemporaryPassword(4)).toHaveLength(12);
        expect(new Set(Array.from({ length: 50 }, () => generateTemporaryPassword())).size).toBe(50);
    });
});

describe('AccountProvisioningService.resetTraineePassword', () => {
    it('sets a generated password: the trainee signs in with it, must change it, and the old password stops working', async () => {
        const { h, actor, user } = await setup();

        const result = await h.provisioning.resetTraineePassword(actor, user.userId);

        expect(Object.keys(result)).toEqual(['temporaryPassword']);
        expect(passwordProblem(result.temporaryPassword)).toBeNull();
        await expect(h.service.login({ identifier: user.userId, password: PASSWORD })).rejects.toThrow();
        const login = await h.service.login({ identifier: user.userId, password: result.temporaryPassword });
        expect(login.user).toMatchObject({ id: user.userId, role: 'USER', mustChangePassword: true });
    });

    it('stores only a scrypt hash of the password and sets passwordChangedAt', async () => {
        const { h, actor, user } = await setup();
        const { temporaryPassword } = await h.provisioning.resetTraineePassword(actor, user.userId);
        const credential = h.db.rows('credential').find((c: Record<string, any>) => c.userId === user.userId)!;
        expect(credential.passwordHash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
        expect(await verifyPassword(temporaryPassword, credential.passwordHash)).toBe(true);
        expect(credential.passwordChangedAt).toBeInstanceOf(Date);
    });

    it('ends every active session of the trainee and leaves the sessions of others', async () => {
        const { h, actor, user, pm } = await setup();
        await h.service.login({ identifier: user.userId, password: PASSWORD });
        await h.service.login({ identifier: user.userId, password: PASSWORD });
        await h.service.login({ identifier: pm.email, password: PASSWORD });

        await h.provisioning.resetTraineePassword(actor, user.userId);

        const sessions = h.db.rows('session') as Record<string, any>[];
        expect(sessions.filter((s) => s.userId === user.userId && s.endedAt === null)).toHaveLength(0);
        expect(sessions.filter((s) => s.userId === user.userId)).toHaveLength(2);
        expect(sessions.filter((s) => s.pmId === pm.pmId && s.endedAt === null)).toHaveLength(1);
    });

    it('marks the unused password-reset links of the trainee as used', async () => {
        const { h, actor, user } = await setup();
        await h.service.forgotPassword({ workEmail: user.email });
        expect((h.db.rows('authToken') as Record<string, any>[]).filter((t) => t.usedAt === null)).toHaveLength(1);

        await h.provisioning.resetTraineePassword(actor, user.userId);

        expect((h.db.rows('authToken') as Record<string, any>[]).every((t) => t.usedAt !== null)).toBe(true);
    });

    it('records an event with the PM id and the user id only, and a notice for the trainee', async () => {
        const { h, actor, user, workspace } = await setup();

        await h.provisioning.resetTraineePassword(actor, user.userId);

        expect(h.db.rows('outboxEvent')).toHaveLength(1);
        expect(h.db.rows('outboxEvent')[0]).toMatchObject({
            workspaceId: workspace.id,
            type: 'auth.password_reset_by_pm',
            payload: { accountRole: 'USER', accountId: user.userId, actorPmId: 'PM001' },
        });
        expect(h.db.rows('notification')).toHaveLength(1);
        expect(h.db.rows('notification')[0]).toMatchObject({
            workspaceId: workspace.id,
            userId: user.userId,
            title: 'Your PM reset your password',
            message: 'Your PM reset your password. Sign in with the temporary password and choose a new one.',
        });
    });

    it('the password appears only in the response: not in the rows, the mail, the log or the notices', async () => {
        const { h, actor, user } = await setup();
        const logged: string[] = [];
        const logger = (h.provisioning as unknown as { logger: { log: (m: string) => void; warn: (m: string) => void } }).logger;
        vi.spyOn(logger, 'log').mockImplementation((m: string) => void logged.push(m));
        vi.spyOn(logger, 'warn').mockImplementation((m: string) => void logged.push(m));

        const { temporaryPassword } = await h.provisioning.resetTraineePassword(actor, user.userId);

        const stored = JSON.stringify([h.db.rows('notification'), h.db.rows('outboxEvent'), h.db.rows('authToken'), h.db.rows('session'), h.db.rows('user')]);
        expect(stored).not.toContain(temporaryPassword);
        expect(JSON.stringify(h.db.rows('credential'))).not.toContain(temporaryPassword);
        // Since R12 the trainee gets a notice by email; it must never carry the password.
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(JSON.stringify(h.mail.send.mock.calls)).not.toContain(temporaryPassword);
        expect(logged.join('\n')).not.toContain(temporaryPassword);
        expect(logged.some((line) => line.includes('password_reset_by_pm') && line.includes(user.userId))).toBe(true);
    });

    it('answers 404 for a PM id, an unknown id and a user of another workspace', async () => {
        const { h, actor, user } = await setup();
        const other = h.db.addWorkspace({ slug: 'other' });
        const foreign = h.db.addUser(h.passwordHash, { userId: 'BS9001', email: 'foreign@example.test', workspaceId: other.id });

        for (const id of ['PM001', 'BS0000', foreign.userId, '', ' ', 'x'.repeat(200)]) {
            await expect(h.provisioning.resetTraineePassword(actor, id)).rejects.toThrow(NotFoundException);
        }
        // Nothing changed for the foreign user, and the message does not say which case it was.
        const error = await h.provisioning.resetTraineePassword(actor, foreign.userId).catch((e: Error) => e);
        expect((error as Error).message).toBe('Trainee not found.');
        expect(h.db.rows('credential').find((c: Record<string, any>) => c.userId === foreign.userId)!.passwordHash).toBe(h.passwordHash);
        expect(h.db.rows('outboxEvent')).toHaveLength(0);
        expect(user.mustChangePassword).not.toBe(true);
    });

    it('answers 409 for an archived user or one past the departure date, and changes nothing', async () => {
        const { h, actor, user } = await setup();
        const archived = h.db.addUser(h.passwordHash, { userId: 'BS9002', email: 'a@example.test', archivedAt: new Date() });
        const departed = h.db.addUser(h.passwordHash, { userId: 'BS9003', email: 'd@example.test', departureDate: new Date(Date.now() - 5 * 86_400_000) });

        for (const target of [archived, departed]) {
            await expect(h.provisioning.resetTraineePassword(actor, target.userId)).rejects.toThrow(ConflictException);
            expect(h.db.rows('credential').find((c: Record<string, any>) => c.userId === target.userId)!.passwordHash).toBe(h.passwordHash);
        }
        expect(h.db.rows('outboxEvent')).toHaveLength(0);
        expect(user.userId).toBe('BS23001');
    });

    it('refuses a trainee or a PM of another workspace as the actor', async () => {
        const { h, user, pm } = await setup();
        const other = h.db.addWorkspace({ slug: 'other' });
        await expect(h.provisioning.resetTraineePassword({ sub: user.userId, role: 'USER' as never, workspaceId: user.workspaceId }, user.userId)).rejects.toThrow(ForbiddenException);
        await expect(h.provisioning.resetTraineePassword({ sub: pm.pmId, role: 'PM', workspaceId: other.id }, user.userId)).rejects.toThrow(ForbiddenException);
        expect(h.db.rows('outboxEvent')).toHaveLength(0);
    });

    it('any PM of the workspace may reset any user of it (not only the one who created the account)', async () => {
        const { h, user, workspace } = await setup();
        const second = h.db.addPm(h.passwordHash, { pmId: 'PM002', email: 'pm002@bs23.test', workspaceId: workspace.id });
        await expect(h.provisioning.resetTraineePassword(actorOf(second), user.userId)).resolves.toHaveProperty('temporaryPassword');
        expect(h.db.rows('outboxEvent')[0]).toMatchObject({ payload: { actorPmId: 'PM002' } });
    });
});
