import { readFileSync } from 'node:fs';

import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
} from '@nestjs/common';

import {
    NEW_PASSWORD,
    makeHarness,
    seedAccounts,
} from '../../../support/identity-harness.js';
import { XP_RULE_DEFAULTS } from '../../../../src/modules/growth-core/xp/xp-rules.defaults.js';
import { provisionInitialPm } from '../../../../src/modules/identity/provisioning.js';

const TEMP = 'Temp0rary!pw1';

const actorOf = (pm: Record<string, any>) => ({
    sub: pm.pmId as string,
    role: 'PM' as const,
    workspaceId: pm.workspaceId as string,
});

const newPm = (overrides: Record<string, unknown> = {}) => ({
    pmId: 'BS2102',
    name: 'Second PM',
    email: 'Second.PM@Example.com',
    password: TEMP,
    ...overrides,
});

// A departure date that is always in the future, whatever day the tests run.
const isoDay = (daysFromNow: number) =>
    new Date(Date.now() + daysFromNow * 86_400_000).toISOString().slice(0, 10);

async function setup(env: Record<string, string> = {}) {
    const h = await makeHarness({ IDENTITY_EXPOSE_DEV_TOKENS: 'true', ...env });
    const seeded = await seedAccounts(h);

    return { h, ...seeded, actor: actorOf(seeded.pm) };
}

describe('AccountProvisioningService.createPm (Add PM, PRD FR-DIR-09)', () => {
    it('lets an authorized PM create a PM in the SAME workspace, verified at once, with the typed password', async () => {
        const { h, actor, workspace } = await setup();

        const result = await h.provisioning.createPm(actor, newPm());

        expect(result).toMatchObject({
            pmId: 'BS2102',
            workspaceId: workspace.id,
            name: 'Second PM',
            email: 'second.pm@example.com',
            mustChangePassword: true,
        });
        expect(h.db.rows('pm')[1]).toMatchObject({
            pmId: 'BS2102',
            workspaceId: workspace.id,
            emailVerified: true,
            mustChangePassword: true,
        });
        expect(h.db.rows('credential')[2]).toMatchObject({ pmId: 'BS2102', userId: null });
        // No token of any kind: no verification link and no invitation.
        expect(h.db.rows('authToken')).toHaveLength(0);
    });

    it('stores a scrypt hash, never the password, and the answer carries no secret', async () => {
        const { h, actor } = await setup();

        const result = await h.provisioning.createPm(actor, newPm());

        const credential = h.db.rows('credential')[2];
        expect(credential.passwordHash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
        expect(JSON.stringify(h.db.rows('credential'))).not.toContain(TEMP);
        expect(JSON.stringify(result)).not.toContain(TEMP);
    });

    it('the new PM signs in at once with the email address, and must change the password', async () => {
        const { h, actor } = await setup();
        await h.provisioning.createPm(actor, newPm());

        const login = await h.service.login({ identifier: 'SECOND.pm@example.com', password: TEMP });

        expect(login.user).toMatchObject({ id: 'BS2102', role: 'PM', mustChangePassword: true });
    });

    it('mails the credentials and says to sign in with the email address; emailSent follows the provider', async () => {
        const { h, actor } = await setup();

        // The harness mail transport delivers nothing, like the console and disabled providers.
        await expect(h.provisioning.createPm(actor, newPm())).resolves.toMatchObject({ emailSent: false });

        expect(h.mail.send).toHaveBeenCalledTimes(1);
        const [{ to, text }] = h.mail.send.mock.calls[0];
        expect(to).toBe('second.pm@example.com');
        expect(text).toContain('Account ID: BS2102');
        expect(text).toContain('Sign in with your email address: second.pm@example.com');
        expect(text).toContain(TEMP);
        expect(text).not.toContain('token=');

        h.mail.send.mockRejectedValueOnce(new Error('mail server down'));
        await expect(
            h.provisioning.createPm(actor, newPm({ pmId: 'BS2103', email: 'third@example.com' })),
        ).resolves.toMatchObject({ pmId: 'BS2103', emailSent: false });
        h.mail.send.mockResolvedValueOnce({ delivered: true, transport: 'console' });
        await expect(
            h.provisioning.createPm(actor, newPm({ pmId: 'BS2104', email: 'fourth@example.com' })),
        ).resolves.toMatchObject({ emailSent: true });
    });

    it('records a notification for the new PM, in the same transaction (FR-14)', async () => {
        const { h, actor, workspace } = await setup();

        await h.provisioning.createPm(actor, newPm());

        expect(h.db.rows('notification')).toHaveLength(1);
        expect(h.db.rows('notification')[0]).toMatchObject({
            workspaceId: workspace.id,
            pmId: 'BS2102',
            userId: null,
            readAt: null,
        });
        const stored = JSON.stringify(h.db.rows('notification'));
        expect(stored).not.toContain(TEMP);
        expect(stored).not.toContain('second.pm@example.com');
    });

    it('refuses a Trainee, an unknown PM and a PM of another workspace (nothing is created)', async () => {
        const { h, user, pm, actor } = await setup();
        const other = h.db.addWorkspace({ slug: 'other' });

        await expect(
            h.provisioning.createPm({ sub: user.userId, role: 'USER', workspaceId: user.workspaceId }, newPm()),
        ).rejects.toThrow(ForbiddenException);
        await expect(
            h.provisioning.createPm({ ...actor, sub: 'PM999' }, newPm()),
        ).rejects.toThrow(ForbiddenException);
        // The caller claims another workspace than the PM really belongs to.
        await expect(
            h.provisioning.createPm({ ...actor, workspaceId: other.id }, newPm()),
        ).rejects.toThrow(ForbiddenException);
        // A trainee id presented as a PM role is still not a PM row.
        await expect(
            h.provisioning.createPm({ sub: 'BS23001', role: 'PM', workspaceId: pm.workspaceId }, newPm()),
        ).rejects.toThrow(ForbiddenException);

        expect(h.db.rows('pm')).toHaveLength(1);
        expect(h.db.rows('authToken')).toHaveLength(0);
        expect(h.db.rows('notification')).toHaveLength(0);
    });

    it('validates the input: all four fields are required', async () => {
        const { h, actor } = await setup();
        const bad = (overrides: Record<string, unknown>) =>
            expect(h.provisioning.createPm(actor, newPm(overrides) as never)).rejects.toThrow(BadRequestException);

        await bad({ pmId: 'BS23001' });
        await bad({ pmId: 'pm002' });
        await bad({ pmId: 'PM2' });
        await bad({ pmId: undefined });
        await bad({ name: '   ' });
        await bad({ name: undefined });
        await bad({ email: 'not-an-email' });
        await bad({ email: undefined });
        await bad({ password: 'short' });
        await bad({ password: 'x'.repeat(129) });
        await bad({ password: undefined }); // no invitation mode: the password is required
        expect(h.db.rows('pm')).toHaveLength(1);
    });

    it('rejects an email already used by any PM or user, in any case and in any workspace', async () => {
        const { h, actor } = await setup();
        const other = h.db.addWorkspace({ slug: 'other' });
        h.db.addPm('hash', { pmId: 'PM050', workspaceId: other.id, email: 'taken.pm@example.com' });
        h.db.addUser('hash', { userId: 'BS23050', workspaceId: other.id, email: 'taken.user@example.com', pmId: 'PM050' });

        for (const email of ['PM001@bs23.test', 'Taken.PM@Example.com', 'taken.user@EXAMPLE.com']) {
            await expect(h.provisioning.createPm(actor, newPm({ email }))).rejects.toThrow(ConflictException);
        }
        expect(h.db.rows('pm')).toHaveLength(2);
    });

    it('rejects a PM ID that already exists', async () => {
        const { h, actor } = await setup();
        await h.provisioning.createPm(actor, newPm());

        await expect(
            h.provisioning.createPm(actor, newPm({ email: 'another@example.com' })),
        ).rejects.toThrow('PM ID already exists.');
    });

    it('maps the database email trigger and a unique-key race to a conflict, not a 500', async () => {
        const { h, actor } = await setup();
        const create = h.db.pm.create.bind(h.db.pm);

        h.db.pm.create = async () => {
            throw new Error('email second.pm@example.com is already used by a User');
        };
        await expect(h.provisioning.createPm(actor, newPm())).rejects.toThrow('Email is already in use.');

        h.db.pm.create = async () => {
            throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        };
        await expect(h.provisioning.createPm(actor, newPm())).rejects.toThrow('PM ID already exists.');

        h.db.pm.create = async () => {
            throw new Error('connection lost');
        };
        await expect(h.provisioning.createPm(actor, newPm())).rejects.toThrow('connection lost');

        h.db.pm.create = create;
    });

    it('rolls everything back when a later step fails, including the notice (no half-created PM)', async () => {
        const { h, actor } = await setup();

        for (const table of ['credential', 'notification'] as const) {
            const original = h.db[table].create.bind(h.db[table]);

            h.db[table].create = async () => {
                throw new Error('boom');
            };
            await expect(h.provisioning.createPm(actor, newPm())).rejects.toThrow('boom');

            expect(h.db.rows('pm')).toHaveLength(1);
            expect(h.db.rows('credential')).toHaveLength(2);
            expect(h.db.rows('authToken')).toHaveLength(0);
            expect(h.db.rows('notification')).toHaveLength(0);
            h.db[table].create = original;
        }
    });

    it('a PM created this way only gets the creating PM\'s workspace, never one chosen by the input', async () => {
        const { h, actor, workspace } = await setup();
        const other = h.db.addWorkspace({ slug: 'other' });

        await h.provisioning.createPm(actor, newPm({ workspaceId: other.id }));

        expect(h.db.rows('pm')[1].workspaceId).toBe(workspace.id);
    });
});

describe('AccountProvisioningService.createTrainee (Add Trainee, PRD FR-DIR-04, temporary password)', () => {
    const traineeInput = (overrides: Record<string, unknown> = {}) => ({
        userId: 'bs2302',
        name: 'New Trainee',
        email: 'New.Trainee@Example.com',
        temporaryPassword: TEMP,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        resource: 'TRAINEE',
        onboardDate: '2026-02-01',
        departureDate: isoDay(365),
        skillAssessmentMinutes: 60,
        skillAssessmentMarks: 100,
        teamIds: [] as string[],
        ...overrides,
    });

    async function withTeam(env: Record<string, string> = {}) {
        const ctx = await setup(env);
        const team = ctx.h.db.addTeam({ workspaceId: ctx.workspace.id, pmId: ctx.pm.pmId });

        return { ...ctx, team, input: (o: Record<string, unknown> = {}) => traineeInput({ teamIds: [team.id], ...o }) };
    }

    it('creates the user (managed by the actor), memberships and credential; the account is active at once', async () => {
        const { h, actor, workspace, team, input } = await withTeam();
        const departureDate = isoDay(365);

        const result = await h.provisioning.createTrainee(actor, input({ departureDate }));

        expect(result).toMatchObject({
            userId: 'BS2302',
            workspaceId: workspace.id,
            pmId: 'PM001',
            email: 'new.trainee@example.com',
            resource: 'TRAINEE',
            departureDate,
            skillAssessmentMinutes: 60,
            skillAssessmentMarks: 100,
            teamIds: [team.id],
            active: true,
            mustChangePassword: true,
        });
        expect(h.db.rows('user')[1]).toMatchObject({
            userId: 'BS2302',
            pmId: 'PM001',
            workspaceId: workspace.id,
            position: 'BACKEND',
            attendanceMode: 'ONLINE',
            skillAssessmentMinutes: 60,
            skillAssessmentMarks: 100,
            mustChangePassword: true,
            emailVerified: true,
            archivedAt: null,
        });
        expect(h.db.rows('user')[1].departureDate.toISOString().slice(0, 10)).toBe(departureDate);
        expect(h.db.rows('membership')).toMatchObject([{ teamId: team.id, userId: 'BS2302', workspaceId: workspace.id }]);
        expect(h.db.rows('credential')[2]).toMatchObject({ userId: 'BS2302', pmId: null });
        expect(h.db.rows('credential')[2].passwordHash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
        expect(JSON.stringify(result)).not.toContain(TEMP);
    });

    it('puts the team names and the account details in the new user email', async () => {
        const { h, actor, workspace, team } = await withTeam();
        const second = h.db.addTeam({ workspaceId: workspace.id, pmId: 'PM001', name: 'Team Beta' });
        const departureDate = isoDay(365);

        await h.provisioning.createTrainee(
            actor,
            traineeInput({ teamIds: [second.id, team.id], departureDate, position: 'OTHER', customPosition: 'DevOps' }),
        );

        const { text } = h.mail.send.mock.calls[0][0];
        for (const line of [
            'Team: Team Alpha, Team Beta',
            'Position: DevOps',
            'Resource: Trainee',
            'Attendance mode: Online',
            'Onboarding date: 2026-02-01',
            `Departure date: ${departureDate}`,
        ]) {
            expect(text).toContain(`${line}
`);
        }
    });

    it('does not depend on email: the credentials are mailed best effort, no token is created, and the trainee signs in with the Trainee ID', async () => {
        const { h, actor, input } = await withTeam();

        const created = await h.provisioning.createTrainee(actor, input());

        // The harness mail transport delivers nothing, like the console and disabled providers.
        expect(created.emailSent).toBe(false);
        expect(h.mail.send).toHaveBeenCalledTimes(1);
        expect(h.mail.send.mock.calls[0][0].to).toBe('new.trainee@example.com');
        expect(h.mail.send.mock.calls[0][0].text).toContain('BS2302');
        expect(h.mail.send.mock.calls[0][0].text).toContain(TEMP);
        // A user signs in with the ID, so the "use your email address" line is for PMs only.
        expect(h.mail.send.mock.calls[0][0].text).not.toContain('Sign in with your email address');
        expect(h.db.rows('authToken')).toHaveLength(0);

        const login = await h.service.login({ identifier: 'bs2302', password: TEMP });
        expect(login.user).toMatchObject({ id: 'BS2302', role: 'USER', mustChangePassword: true });
        await expect(
            h.service.login({ identifier: 'new.trainee@example.com', password: TEMP }),
        ).rejects.toThrow('Invalid credentials.');
    });

    it('reports emailSent true only when the mail provider delivered it', async () => {
        const { h, actor, input } = await withTeam();
        h.mail.send.mockResolvedValueOnce({ delivered: true, transport: 'console' });

        await expect(h.provisioning.createTrainee(actor, input())).resolves.toMatchObject({ emailSent: true });
    });

    it('keeps the account when sending the email fails', async () => {
        const { h, actor, input } = await withTeam();
        h.mail.send.mockRejectedValueOnce(new Error('mail server down'));

        await expect(h.provisioning.createTrainee(actor, input())).resolves.toMatchObject({ emailSent: false });
        expect(h.db.rows('user')).toHaveLength(2);
        await expect(h.service.login({ identifier: 'BS2302', password: TEMP })).resolves.toBeDefined();
    });

    it('first login requires a password change; afterwards the flag is cleared and the temporary password stops working', async () => {
        const { h, actor, input } = await withTeam();
        await h.provisioning.createTrainee(actor, input());

        const first = await h.service.login({ identifier: 'BS2302', password: TEMP });
        await h.service.login({ identifier: 'BS2302', password: TEMP });
        const [current] = h.db.rows('session');

        await h.service.changePassword('USER', 'BS2302', first.user.workspaceId, current.id as string, {
            currentPassword: TEMP,
            newPassword: NEW_PASSWORD,
            confirmPassword: NEW_PASSWORD,
        });

        expect(h.db.rows('user')[1].mustChangePassword).toBe(false);
        // The device that changed the password stays signed in, the other one is signed out.
        expect(h.db.rows('session')[0].endedAt).toBeNull();
        expect(h.db.rows('session')[1].endedAt).toBeInstanceOf(Date);
        await expect(h.service.login({ identifier: 'BS2302', password: TEMP })).rejects.toThrow('Invalid credentials.');
        const again = await h.service.login({ identifier: 'BS2302', password: NEW_PASSWORD });
        expect(again.user.mustChangePassword).toBe(false);
    });

    it('records a notification for the trainee (no password in it)', async () => {
        const { h, actor, workspace, input } = await withTeam();

        await h.provisioning.createTrainee(actor, input());

        expect(h.db.rows('notification')).toMatchObject([
            { workspaceId: workspace.id, userId: 'BS2302', pmId: null, link: '/change-password' },
        ]);
        const stored = JSON.stringify(h.db.rows('notification'));
        expect(stored).not.toContain(TEMP);
        expect(stored).not.toContain('new.trainee@example.com');
    });

    it('only an authorized PM may create: Trainee, unknown PM and wrong-workspace claim are refused (nothing is created)', async () => {
        const { h, actor, user, input } = await withTeam();
        const other = h.db.addWorkspace({ slug: 'other' });

        await expect(
            h.provisioning.createTrainee({ sub: user.userId, role: 'USER', workspaceId: user.workspaceId }, input()),
        ).rejects.toThrow(ForbiddenException);
        await expect(h.provisioning.createTrainee({ ...actor, sub: 'PM999' }, input())).rejects.toThrow(ForbiddenException);
        await expect(h.provisioning.createTrainee({ ...actor, workspaceId: other.id }, input())).rejects.toThrow(ForbiddenException);

        expect(h.db.rows('user')).toHaveLength(1);
        expect(h.db.rows('membership')).toHaveLength(0);
    });

    it('never takes the workspace, PM or role from the input', async () => {
        const { h, actor, workspace, input } = await withTeam();
        const other = h.db.addWorkspace({ slug: 'other' });

        await h.provisioning.createTrainee(actor, input({ workspaceId: other.id, pmId: 'PM777', role: 'PM' }));

        expect(h.db.rows('user')[1]).toMatchObject({ workspaceId: workspace.id, pmId: 'PM001' });
    });

    describe('teams of the workspace and workspace isolation', () => {
        it('a team created by ANOTHER PM of the same workspace is accepted; an unknown team is refused', async () => {
            const { h, actor, workspace, input } = await withTeam();
            h.db.addPm('hash', { pmId: 'PM002', workspaceId: workspace.id, email: 'pm002@bs23.test' });
            const theirs = h.db.addTeam({ workspaceId: workspace.id, pmId: 'PM002', name: 'PM002 team' });

            const unknown = await h.provisioning.createTrainee(actor, input({ teamIds: ['no-such-team'] })).catch((e) => e);
            expect(unknown).toBeInstanceOf(BadRequestException);
            expect(h.db.rows('user')).toHaveLength(1);

            const created = await h.provisioning.createTrainee(actor, input({ teamIds: [theirs.id] }));
            expect(created.teamIds).toEqual([theirs.id]);
            expect(h.db.rows('membership')).toHaveLength(1);
        });

        it('one team of the actor and one team of another PM of the workspace are both accepted', async () => {
            const { h, actor, workspace, team, input } = await withTeam();
            h.db.addPm('hash', { pmId: 'PM002', workspaceId: workspace.id, email: 'pm002@bs23.test' });
            const theirs = h.db.addTeam({ workspaceId: workspace.id, pmId: 'PM002', name: 'PM002 team' });

            const created = await h.provisioning.createTrainee(actor, input({ teamIds: [team.id, theirs.id] }));
            expect(new Set(created.teamIds)).toEqual(new Set([team.id, theirs.id]));
            expect(h.db.rows('membership')).toHaveLength(2);
        });

        it('each PM becomes the pmId of the trainees they create', async () => {
            const { h, actor, workspace, input } = await withTeam();
            const second = h.db.addPm(h.passwordHash, { pmId: 'PM002', workspaceId: workspace.id, email: 'pm002@bs23.test' });
            const theirs = h.db.addTeam({ workspaceId: workspace.id, pmId: 'PM002', name: 'PM002 team' });

            await h.provisioning.createTrainee(actor, input());
            await h.provisioning.createTrainee(actorOf(second), input({
                userId: 'BS2303', email: 'three@example.com', teamIds: [theirs.id],
            }));

            const managed = (pmId: string) => h.db.rows('user').filter((row) => row.pmId === pmId).map((row) => row.userId);
            expect(managed('PM001')).toEqual(['BS23001', 'BS2302']);
            expect(managed('PM002')).toEqual(['BS2303']);
        });

        it('a team of another workspace and an archived team are refused', async () => {
            const { h, actor, workspace, input } = await withTeam();
            const other = h.db.addWorkspace({ slug: 'other' });
            const otherPm = h.db.addPm('hash', { pmId: 'PM050', workspaceId: other.id, email: 'p50@bs23.test' });
            const foreign = h.db.addTeam({ workspaceId: other.id, pmId: otherPm.pmId, name: 'Foreign' });
            // Same PM id on the team but another workspace: still refused.
            const crossed = h.db.addTeam({ workspaceId: other.id, pmId: 'PM001', name: 'Crossed' });
            const archived = h.db.addTeam({ workspaceId: workspace.id, pmId: 'PM001', name: 'Old', archivedAt: new Date() });

            // Another workspace stays closed, also when the team's pmId is the actor's own.
            for (const teamIds of [[foreign.id], [crossed.id], [archived.id], ['nope']]) {
                await expect(h.provisioning.createTrainee(actor, input({ teamIds }))).rejects.toThrow(BadRequestException);
            }
            expect(h.db.rows('user')).toHaveLength(1);
            expect(h.db.rows('membership')).toHaveLength(0);
        });
    });

    it('creates a user with no team; they can join one later', async () => {
        const { h, actor, input } = await withTeam();

        const result = await h.provisioning.createTrainee(actor, input({ teamIds: [] }));
        const withoutField = await h.provisioning.createTrainee(
            actor,
            input({ userId: 'BS2303', email: 'noteam2@example.com', teamIds: undefined }),
        );

        expect(result.teamIds).toEqual([]);
        expect(withoutField.teamIds).toEqual([]);
        expect(h.db.rows('membership')).toHaveLength(0);
    });

    it('requires account fields while assessment settings are optional', async () => {
        const { h, actor, input } = await withTeam();

        for (const field of [
            'userId', 'name', 'email', 'temporaryPassword', 'position', 'attendanceMode',
            'onboardDate', 'departureDate',
        ]) {
            await expect(
                h.provisioning.createTrainee(actor, input({ [field]: undefined }) as never),
            ).rejects.toThrow(BadRequestException);
        }
        expect(h.db.rows('user')).toHaveLength(1);

        // `resource` defaults to TRAINEE.
        const created = await h.provisioning.createTrainee(actor, input({ resource: undefined }));
        expect(created.resource).toBe('TRAINEE');
    });

    it('stores a custom position title and rejects a blank one', async () => {
        const { h, actor, input } = await withTeam();
        await expect(h.provisioning.createTrainee(actor, input({
            position: 'OTHER', customPosition: ' ',
        }))).rejects.toThrow('Enter a position name');
        await h.provisioning.createTrainee(actor, input({
            position: 'OTHER', customPosition: '  UX Designer  ',
        }));
        expect(h.db.rows('user')).toContainEqual(expect.objectContaining({
            userId: 'BS2302', position: 'OTHER', customPosition: 'UX Designer',
        }));
    });

    it('validates every field', async () => {
        const { h, actor, input } = await withTeam();
        const bad = (overrides: Record<string, unknown>) =>
            expect(h.provisioning.createTrainee(actor, input(overrides))).rejects.toThrow(BadRequestException);

        await bad({ userId: 'PM002' }); // looks like a PM ID
        await bad({ userId: 'a@b.com' });
        await bad({ userId: 'x' });
        await bad({ name: ' ' });
        await bad({ email: 'nope' });
        await bad({ temporaryPassword: 'short' });
        await bad({ position: 'DESIGNER' });
        await bad({ attendanceMode: 'HYBRID' });
        await bad({ resource: 'ADMIN' });
        await bad({ onboardDate: '2026-13-40' });
        await bad({ onboardDate: '01/02/2026' });
        await bad({ departureDate: '2026-01-01' }); // not after onboarding
        await bad({ departureDate: 'soon' });
        await bad({ onboardDate: '2020-01-01', departureDate: '2021-01-01' }); // already past
        await bad({ skillAssessmentMinutes: 0 });
        await bad({ skillAssessmentMinutes: -1 });
        await bad({ skillAssessmentMinutes: 60.5 });
        await bad({ skillAssessmentMinutes: Number.NaN });
        await bad({ skillAssessmentMinutes: 'abc' });
        await bad({ skillAssessmentMinutes: 2147483648 });
        await bad({ skillAssessmentMarks: 0 });
        await bad({ skillAssessmentMarks: 1001 });
        expect(h.db.rows('user')).toHaveLength(1);
    });

    describe('the departure date and the Central R&D details', () => {
        it.each([undefined, null, ''])('a CENTRAL_RND user may be created with no departure date (%s)', async (departureDate) => {
            const { h, actor, input } = await withTeam();

            const result = await h.provisioning.createTrainee(actor, input({ resource: 'CENTRAL_RND', departureDate }));

            expect(result).toMatchObject({ userId: 'BS2302', resource: 'CENTRAL_RND', departureDate: null, active: true });
            expect(h.db.rows('user')[1]).toMatchObject({ userId: 'BS2302', resource: 'CENTRAL_RND', departureDate: null, archivedAt: null });
            // The credentials email still goes out, and says there is no date instead of printing "undefined".
            const { text } = h.mail.send.mock.calls[0][0];
            expect(text).toContain('Departure date: Not set\n');
            expect(text).not.toContain('undefined');
        });

        it.each(['TRAINEE', 'INDUSTRIAL_ATTACHMENT', 'SBU'])('a %s user cannot be created with no departure date (400)', async (resource) => {
            const { h, actor, input } = await withTeam();
            for (const departureDate of [undefined, null, '']) {
                await expect(h.provisioning.createTrainee(actor, input({ resource, departureDate }))).rejects.toThrow('Departure date is required (YYYY-MM-DD).');
            }
            expect(h.db.rows('user')).toHaveLength(1);
        });

        it('a user with no resource (the default, TRAINEE) still needs a departure date', async () => {
            const { h, actor, input } = await withTeam();
            await expect(h.provisioning.createTrainee(actor, input({ resource: undefined, departureDate: undefined }))).rejects.toThrow(BadRequestException);
            expect(h.db.rows('user')).toHaveLength(1);
        });

        it('a departure date that is sent is still checked for a CENTRAL_RND user', async () => {
            const { h, actor, input } = await withTeam();
            const bad = (overrides: Record<string, unknown>) =>
                expect(h.provisioning.createTrainee(actor, input({ resource: 'CENTRAL_RND', ...overrides }))).rejects.toThrow(BadRequestException);
            await bad({ departureDate: 'soon' });
            await bad({ departureDate: '2026-01-01' }); // not after onboarding
            await bad({ onboardDate: '2020-01-01', departureDate: '2021-01-01' }); // already past
            expect(h.db.rows('user')).toHaveLength(1);
        });

        it('saves the seven details exactly as written (trimmed), and the date as a day', async () => {
            const { h, actor, input } = await withTeam();

            await h.provisioning.createTrainee(
                actor,
                input({
                    resource: 'CENTRAL_RND',
                    departureDate: undefined,
                    expertise: '  Node.js, SQL ',
                    billType: ' Non-billed ',
                    nonBilledSince: '2026-12-01',
                    sbu: 'SBU 7',
                    plannedStatus: '  Next back-end project ',
                    experience: '3 years',
                    notes: '  free from January  ',
                }),
            );

            expect(h.db.rows('user')[1]).toMatchObject({
                expertise: 'Node.js, SQL',
                billType: 'Non-billed',
                nonBilledSince: new Date('2026-12-01T00:00:00Z'),
                sbu: 'SBU 7',
                plannedStatus: 'Next back-end project',
                experience: '3 years',
                notes: 'free from January',
            });
        });

        it('stores an empty detail as null and writes no detail column when none is sent', async () => {
            const { h, actor, input } = await withTeam();
            await h.provisioning.createTrainee(actor, input({ resource: 'CENTRAL_RND', departureDate: undefined, expertise: '   ', billType: '', nonBilledSince: '', notes: null }));
            expect(h.db.rows('user')[1]).toMatchObject({ expertise: null, billType: null, nonBilledSince: null, notes: null });

            await h.provisioning.createTrainee(actor, input({ userId: 'bs2303', email: 'two@example.com' }));
            const plain = h.db.rows('user')[2];
            for (const column of ['expertise', 'billType', 'nonBilledSince', 'sbu', 'plannedStatus', 'experience', 'notes']) {
                expect(plain[column] ?? null).toBeNull();
            }
        });

        it('refuses a detail over its limit, a detail that is not text and a date that is not real; no user is created', async () => {
            const { h, actor, input } = await withTeam();
            const bad = (overrides: Record<string, unknown>, message: string) =>
                expect(h.provisioning.createTrainee(actor, input({ resource: 'CENTRAL_RND', departureDate: undefined, ...overrides }))).rejects.toThrow(message);

            await bad({ expertise: 'x'.repeat(201) }, 'Expertise must be at most 200 characters.');
            await bad({ billType: 'x'.repeat(101) }, 'Bill Type must be at most 100 characters.');
            await bad({ sbu: 'x'.repeat(101) }, 'SBU must be at most 100 characters.');
            await bad({ plannedStatus: 'x'.repeat(101) }, 'Planned Status must be at most 100 characters.');
            await bad({ experience: 'x'.repeat(101) }, 'Yrs of Experience must be at most 100 characters.');
            await bad({ notes: 'x'.repeat(2001) }, 'Note must be at most 2000 characters.');
            await bad({ billType: 5 }, 'Bill Type must be text.');
            await bad({ nonBilledSince: '2026-02-30' }, 'Non-Billed Date must be a real date written as YYYY-MM-DD.');
            await bad({ nonBilledSince: 'last week' }, 'Non-Billed Date must be a real date written as YYYY-MM-DD.');
            expect(h.db.rows('user')).toHaveLength(1);
            expect(h.db.rows('credential')).toHaveLength(2); // only the two seeded accounts
        });

        it('never stores a duration: an old duration text or a Duration (Days) in the request is ignored', async () => {
            const { h, actor, input } = await withTeam();
            await h.provisioning.createTrainee(actor, input({ resource: 'CENTRAL_RND', departureDate: undefined, duration: '6 months', durationDays: 40 } as never));
            const saved = h.db.rows('user')[1];
            expect(saved).not.toHaveProperty('duration');
            expect(saved).not.toHaveProperty('durationDays');
        });

        it('accepts a text of exactly the limit', async () => {
            const { h, actor, input } = await withTeam();
            await h.provisioning.createTrainee(
                actor,
                input({ resource: 'CENTRAL_RND', expertise: 'x'.repeat(200), billType: 'x'.repeat(100), sbu: 'x'.repeat(100), plannedStatus: 'x'.repeat(100), experience: 'x'.repeat(100), notes: 'x'.repeat(2000) }),
            );
            expect(h.db.rows('user')[1].notes).toHaveLength(2000);
        });

        it('keeps the credentials email as it is: the details are not in it', async () => {
            const { h, actor, input } = await withTeam();
            await h.provisioning.createTrainee(actor, input({ resource: 'CENTRAL_RND', billType: 'Secret-bill-type', notes: 'Secret-note', expertise: 'Secret-skill' }));
            const { text } = h.mail.send.mock.calls[0][0];
            expect(text).not.toContain('Secret-');
            expect(text).toContain('Resource: Central RND\n');
        });
    });

    it.each([1, 30, 180, 181, 240, 300, 600, 2147483647])('accepts %i minutes of skill assessment time', async (minutes) => {
        const { h, actor, input } = await withTeam();
        await h.provisioning.createTrainee(actor, input({ skillAssessmentMinutes: minutes }));
        expect(h.db.rows('user')).toHaveLength(2);
    });

    it('rejects a duplicate Trainee ID (409) and an email used by any PM or user in any workspace (409)', async () => {
        const { h, actor, input } = await withTeam();
        const other = h.db.addWorkspace({ slug: 'other' });
        h.db.addPm('hash', { pmId: 'PM050', workspaceId: other.id, email: 'taken.pm@example.com' });

        for (const email of ['bs23001@bs23.test', 'TAKEN.pm@example.com', 'pm001@bs23.test']) {
            await expect(h.provisioning.createTrainee(actor, input({ email }))).rejects.toThrow(ConflictException);
        }
        await h.provisioning.createTrainee(actor, input());
        await expect(h.provisioning.createTrainee(actor, input({ email: 'another@example.com' }))).rejects.toThrow('Trainee ID already exists.');
        expect(h.db.rows('user')).toHaveLength(2);
    });

    it('maps the email trigger and a unique race to 409, and rolls the whole thing back on a later failure', async () => {
        const { h, actor, input } = await withTeam();
        const userCreate = h.db.user.create.bind(h.db.user);

        h.db.user.create = async () => {
            throw new Error('email new.trainee@example.com is already used by a PM');
        };
        await expect(h.provisioning.createTrainee(actor, input())).rejects.toThrow('Email is already in use.');

        h.db.user.create = async () => {
            throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        };
        await expect(h.provisioning.createTrainee(actor, input())).rejects.toThrow('Trainee ID already exists.');
        h.db.user.create = userCreate;

        for (const table of ['membership', 'credential', 'notification'] as const) {
            const original = h.db[table].create.bind(h.db[table]);

            h.db[table].create = async () => {
                throw new Error('boom');
            };
            await expect(h.provisioning.createTrainee(actor, input())).rejects.toThrow('boom');

            expect(h.db.rows('user')).toHaveLength(1);
            expect(h.db.rows('membership')).toHaveLength(0);
            expect(h.db.rows('credential')).toHaveLength(2); // only the two seeded accounts
            expect(h.db.rows('notification')).toHaveLength(0);
            h.db[table].create = original;
        }
    });
});

describe('an email, a PM ID and a User ID are unique in the whole system', () => {
    it('the database rule covers every workspace and both tables, in any letter case', async () => {
        const { h, workspace } = await setup();
        const other = h.db.addWorkspace({ slug: 'other' });

        // Same email: another workspace, other table, other case. All refused by the trigger.
        expect(() => h.db.addPm('hash', { pmId: 'PM050', workspaceId: other.id, email: 'PM001@bs23.test' })).toThrow(/already used by a PM/);
        expect(() => h.db.addUser('hash', { userId: 'BS23050', workspaceId: other.id, pmId: 'PM001', email: 'PM001@BS23.test' })).toThrow(/already used by a PM/);
        expect(() => h.db.addPm('hash', { pmId: 'PM051', workspaceId: other.id, email: 'bs23001@bs23.test' })).toThrow(/already used by a User/);
        expect(() => h.db.addUser('hash', { userId: 'BS23051', workspaceId: other.id, pmId: 'PM001', email: 'BS23001@bs23.test' })).toThrow(/already used by a User/);
        // The IDs are primary keys: a second PM001 or BS23001 cannot exist, in any workspace.
        expect(() => h.db.addPm('hash', { pmId: 'PM001', workspaceId: other.id, email: 'x1@example.com' })).toThrow();
        expect(() => h.db.addUser('hash', { userId: 'BS23001', workspaceId: other.id, pmId: 'PM001', email: 'x2@example.com' })).toThrow();
        expect(h.db.rows('pm')).toHaveLength(1);
        expect(h.db.rows('user')).toHaveLength(1);
        expect(workspace.id).not.toBe(other.id);
    });
});

describe('invitations are stopped (the approved schema cannot separate them from password reset)', () => {
    it('Add PM and Add Trainee create no PASSWORD_RESET token, so no reset-type token can be used to activate or take over a new account', async () => {
        const { h, actor, workspace } = await setup();
        const team = h.db.addTeam({ workspaceId: workspace.id, pmId: 'PM001' });

        await h.provisioning.createPm(actor, newPm());
        await h.provisioning.createTrainee(actor, {
            userId: 'BS2302', name: 'T', email: 't@example.com', temporaryPassword: TEMP,
            position: 'QA', attendanceMode: 'PHYSICAL', onboardDate: '2026-02-01', departureDate: isoDay(100),
            skillAssessmentMinutes: 30, skillAssessmentMarks: 50, teamIds: [team.id],
        });

        expect(h.db.rows('authToken')).toHaveLength(0);
    });

    it('the service has no invitation entry points', async () => {
        const { h } = await setup();

        expect((h.provisioning as unknown as Record<string, unknown>).invite).toBeUndefined();
        expect((h.service as unknown as Record<string, unknown>).activateInvitation).toBeUndefined();
    });
});

describe('provisionInitialPm (operator command, no HTTP route)', () => {
    const input = {
        workspaceName: 'BS23 Training',
        pmName: 'First PM',
        email: 'First.PM@Example.com',
        password: TEMP,
    };

    it('creates a workspace and a verified PM that must change the password', async () => {
        const h = await makeHarness();

        const result = await provisionInitialPm(h.db as never, input);

        expect(result.pmId).toBe('PM001');
        expect(h.db.rows('workspace')[0].slug).toMatch(/^bs23-training-[0-9a-f]{6}$/);
        expect(h.db.rows('pm')[0]).toMatchObject({
            email: 'first.pm@example.com',
            emailVerified: true,
            mustChangePassword: true,
            workspaceId: result.workspaceId,
        });
        const login = await h.service.login({ identifier: 'first.pm@example.com', password: TEMP });
        expect(login.user).toMatchObject({ id: 'PM001', role: 'PM', mustChangePassword: true });
    });

    it('creates the workspace default XP rules row in the same transaction, owned by the new PM', async () => {
        const h = await makeHarness();

        const result = await provisionInitialPm(h.db as never, input);

        expect(h.db.rows('xpRule')).toHaveLength(1);
        expect(h.db.rows('xpRule')[0]).toMatchObject({
            workspaceId: result.workspaceId,
            updatedById: 'PM001',
            ...XP_RULE_DEFAULTS,
        });
    });

    it('refuses to run once any PM exists, so it cannot be used to add accounts later', async () => {
        const h = await makeHarness();
        await seedAccounts(h);

        await expect(provisionInitialPm(h.db as never, input)).rejects.toThrow('A PM account already exists.');
        expect(h.db.rows('pm')).toHaveLength(1);
    });

    it('validates the input and rejects an email already used by a user', async () => {
        const h = await makeHarness();

        await expect(provisionInitialPm(h.db as never, { ...input, email: 'nope' })).rejects.toThrow('valid PM email');
        await expect(provisionInitialPm(h.db as never, { ...input, password: 'short' })).rejects.toThrow('at least 8');
        await expect(provisionInitialPm(h.db as never, { ...input, pmId: 'X1' })).rejects.toThrow('PM ID');
        await expect(provisionInitialPm(h.db as never, { ...input, workspaceName: ' ' })).rejects.toThrow('Workspace name');
        expect(h.db.rows('pm')).toHaveLength(0);
    });
});

describe('the public API surface', () => {
    // Reads the controller source, so it runs the same in any test runner.
    const source = readFileSync(new URL('../../../../src/modules/identity/identity.controller.ts', import.meta.url), 'utf8');
    const routes = [...source.matchAll(/@(Get|Post|Put|Patch|Delete)\('([^']*)'\)/g)]
        .map((match) => `${match[1].toUpperCase()} /auth/${match[2]}`)
        .sort();

    it('has no PM sign-up, no invitation route and no public account-creation route', () => {
        for (const route of routes) {
            expect(route).not.toMatch(/register|signup|sign-up|invit/i);
        }
        expect(source).not.toMatch(/setInitialCredential|activateInvitation|InviteDto/);
    });

    it('exposes exactly the documented routes under /auth', () => {
        expect(source).toContain("@Controller('auth')");
        expect(routes).toEqual(
            [
                'GET /auth/me',
                'POST /auth/accounts/pms',
                'POST /auth/accounts/trainees',
                'POST /auth/accounts/trainees/:userId/reset-password',
                'POST /auth/login',
                'POST /auth/logout',
                'POST /auth/password/change',
                'POST /auth/password/forgot',
                'POST /auth/password/reset',
                'POST /auth/refresh',
            ].sort(),
        );
    });

    it('both account-creation routes are PM-only behind JwtAuthGuard + RolesGuard', () => {
        for (const path of ['accounts/pms', 'accounts/trainees']) {
            const start = source.indexOf(`@Post('${path}')`);
            const block = source.slice(start, source.indexOf('(@Body', start));

            expect(block).toMatch(/@UseGuards\(RateLimitGuard, JwtAuthGuard, RolesGuard\)/);
            expect(block).toMatch(/@Roles\('PM'\)/);
        }

        const reset = source.slice(source.indexOf("@Post('accounts/trainees/:userId/reset-password')"));
        const resetBlock = reset.slice(0, reset.indexOf('resetTraineePassword('));
        expect(resetBlock).toMatch(/@UseGuards\(NoStoreGuard, RateLimitGuard, JwtAuthGuard, RolesGuard\)/);
        expect(resetBlock).toMatch(/@Roles\('PM'\)/);
        expect(resetBlock).toMatch(/@RateLimit\('account-password-reset'\)/);
        expect(resetBlock).toMatch(/@Header\('Cache-Control', 'no-store'\)/);
        // The target comes from the path and the actor from the token; there is no body.
        expect(source).toMatch(/resetTraineePassword\(req\.user, userId\)/);

        // The actor always comes from the verified token, never from the body.
        expect(source).toMatch(/createPm\(req\.user, dto\)/);
        expect(source).toMatch(/createTrainee\(req\.user, dto\)/);
    });
});
