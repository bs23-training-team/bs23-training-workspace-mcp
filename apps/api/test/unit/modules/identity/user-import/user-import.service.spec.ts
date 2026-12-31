import { BadRequestException, ConflictException, ForbiddenException, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { orgToday } from '../../../../../src/modules/identity/account.js';
import type { AccountProvisioningService } from '../../../../../src/modules/identity/account-provisioning.service.js';
import type { MailService } from '../../../../../src/modules/identity/mail.service.js';
import { verifyPassword } from '../../../../../src/modules/identity/password.js';
import { UserImportService } from '../../../../../src/modules/identity/user-import/user-import.service.js';

const order: string[] = [];
// Real scrypt takes tens of milliseconds a password, so the test of a large file swaps it for a stand-in.
const fast = { hash: false };
vi.mock('../../../../../src/modules/identity/password.js', async (importOriginal) => {
    const real = await importOriginal<typeof import('../../../../../src/modules/identity/password.js')>();
    return {
        ...real,
        hashPassword: async (password: string) => {
            order.push('hash');
            return fast.hash ? `${'a'.repeat(32)}:${'b'.repeat(128)}` : real.hashPassword(password);
        },
    };
});

const ACTOR = { sub: 'PM001', role: 'PM' as const, workspaceId: 'ws-1' };
const TEAM_ALPHA = { id: 'team-alpha', name: 'Team Alpha' };
const TEAM_BETA = { id: 'team-beta', name: 'Team Beta' };

type Row = Record<string, unknown>;

function storedUser(over: Row = {}): Row {
    return {
        userId: 'BS2001',
        workspaceId: 'ws-1',
        archivedAt: null,
        name: 'Test User Two',
        email: 'test.two@example.com',
        position: 'BACKEND',
        customPosition: null,
        attendanceMode: 'ONLINE',
        resource: 'TRAINEE',
        onboardDate: new Date('2026-06-01T00:00:00Z'),
        departureDate: new Date('2027-06-30T00:00:00Z'),
        expertise: null,
        billType: null,
        nonBilledSince: null,
        sbu: null,
        plannedStatus: null,
        experience: null,
        notes: null,
        autoFilledFields: [],
        memberships: [{ team: TEAM_ALPHA }],
        ...over,
    };
}

/**
 * A stand-in for Prisma. Reads see `store`. A write made through the TRANSACTION client waits in `pending` and is committed only when the
 * transaction callback finishes; a write made outside it lands in `outside` (a test fails if that is ever used by a save).
 */
function fake(store: { users?: Row[]; pms?: Row[]; teams?: Row[]; memberships?: Row[]; txOwners?: Row[]; txUsers?: Row[] } = {}) {
    const state = { users: store.users ?? [], pms: store.pms ?? [], teams: store.teams ?? [TEAM_ALPHA, TEAM_BETA], memberships: store.memberships ?? [] };
    const committed: { op: string; args: unknown }[] = [];
    const outside: string[] = [];
    let pending: { op: string; args: unknown }[] = [];
    let inTransaction = false;
    const failOn = { op: '', error: null as unknown };
    /** How many rows a write says it changed (an `updateMany` that finds nothing says 0). */
    const counts: Record<string, number> = {};

    const reads = (viaTx: boolean) => ({
        user: {
            // Two kinds of question: some users by ID (the check), or the users of a workspace of one type (the missing list, the archive check).
            findMany: vi.fn(async ({ where, select }: { where: { userId?: { in: string[] }; workspaceId?: string; resource?: string; archivedAt?: null }; select?: Record<string, boolean> }) =>
                (viaTx && store.txUsers ? store.txUsers : state.users)
                    .filter(
                        (u) =>
                            (!where.userId || where.userId.in.includes(u.userId as string)) &&
                            (!where.workspaceId || u.workspaceId === where.workspaceId) &&
                            (!where.resource || u.resource === where.resource) &&
                            (where.archivedAt !== null || u.archivedAt === null),
                    )
                    // Prisma gives only the fields in `select`, when there is one
                    .map((u) => (select ? Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, u[key]])) : u)),
            ),
        },
        pm: { findMany: vi.fn(async ({ where }: { where: { pmId: { in: string[] } } }) => state.pms.filter((p) => where.pmId.in.includes(p.pmId as string))) },
        team: { findMany: vi.fn(async () => state.teams) },
        $queryRaw: vi.fn(async (_strings: TemplateStringsArray, emails: string[]) => {
            const owners = viaTx && store.txOwners ? store.txOwners : [
                ...state.users.map((u) => ({ email: String(u.email).toLowerCase(), id: u.userId })),
                ...state.pms.map((p) => ({ email: String(p.email).toLowerCase(), id: p.pmId })),
            ];
            return owners.filter((o) => emails.includes(o.email as string));
        }),
    });

    const write = (name: string, viaTx: boolean) =>
        vi.fn(async (args: unknown) => {
            if (!viaTx) {
                outside.push(name);
                return {};
            }
            if (failOn.op === name) throw failOn.error;
            pending.push({ op: name, args });
            return { count: counts[name] ?? 1 };
        });
    const writes = (viaTx: boolean) => ({
        user: { ...reads(viaTx).user, createMany: write('user.createMany', viaTx), update: write('user.update', viaTx), updateMany: write('user.updateMany', viaTx) },
        feedbackVersion: { findFirst: vi.fn(async () => ({ version: 2 })), create: write('feedbackVersion.create', viaTx) },
        membership: {
            findMany: vi.fn(async () => state.memberships),
            createMany: write('membership.createMany', viaTx),
            updateMany: write('membership.updateMany', viaTx),
        },
        credential: { createMany: write('credential.createMany', viaTx) },
        notification: { createMany: write('notification.createMany', viaTx) },
        $executeRaw: vi.fn(async (strings: TemplateStringsArray, ids: string[]) => {
            if (viaTx) pending.push({ op: 'lock', args: ids });
            return strings.length;
        }),
    });

    const tx = { ...reads(true), ...writes(true) };
    tx.user = { ...reads(true).user, ...writes(true).user };
    const prisma = {
        ...reads(false),
        ...writes(false),
        $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => {
            order.push('transaction');
            inTransaction = true;
            pending = [];
            try {
                const result = await callback(tx);
                committed.push(...pending);
                return result;
            } finally {
                pending = [];
                inTransaction = false;
            }
        }),
    };
    return { prisma, tx, committed, outside, failOn, counts, wasInTransaction: () => inTransaction };
}

function build(db = fake(), mailSend?: ReturnType<typeof vi.fn>) {
    const send = mailSend ?? vi.fn(async () => ({ delivered: true, transport: 'brevo' }));
    const mail = { send } as unknown as MailService;
    const provisioning = { requireActorPm: vi.fn(async () => ({ pmId: 'PM001', workspaceId: 'ws-1' })) } as unknown as AccountProvisioningService;
    const config = new ConfigService({ WEB_APP_URL: 'http://localhost:3000' });
    const service = new UserImportService(db.prisma as unknown as PrismaService, config, mail, provisioning);
    return { service, db, send, provisioning };
}

const csv = (text: string) => ({ originalname: 'users.csv', buffer: Buffer.from(text), size: text.length });
const HEAD = 'Employee ID,Employee Name,Email,Position,Attendance Mode,User Type,Onboarding Date,Departure Date,Teams';
const NEW_ROW = (n: number, over: Row = {}) => ({
    rowNumber: n + 1,
    userId: `BS${1000 + n}`,
    name: `Test User ${n}`,
    email: `test.user${n}@example.com`,
    position: 'BACKEND',
    attendanceMode: 'ONLINE',
    resource: 'TRAINEE',
    onboardDate: '2026-12-01',
    departureDate: '2027-06-30',
    ...over,
});

/** Everything the server wrote to a log, an error or an answer. */
function listen() {
    const lines: string[] = [];
    const take = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
    vi.spyOn(Logger.prototype, 'log').mockImplementation(take);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(take);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(take);
    return lines;
}

/** The temporary password in the body of a mail. */
const passwordIn = (message: { text: string }) => /Temporary password: (\S+)/.exec(message.text)![1]!;
const mails = (send: ReturnType<typeof vi.fn>) => send.mock.calls.map(([m]) => m as { to: string; subject: string; text: string });

beforeEach(() => {
    // The service logs to the console by default; the tests that read the log replace this with `listen()`.
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
    vi.restoreAllMocks();
    order.length = 0;
    fast.hash = false;
});

describe('preview', () => {
    it('reads the file, answers with every row and every problem, and writes nothing', async () => {
        const db = fake({ users: [storedUser()] });
        const { service } = build(db);
        const answer = await service.preview(
            ACTOR,
            csv(`${HEAD},Favourite colour,Duration (Days)\nBS1001,Test User One,test.one@example.com,Backend,Online,Trainee,01/12/2026,30/06/2027,Team Alpha,blue,9\nBS2001,,,,,,,,,,\nBS1002,,bad,,,,,,,,\n`),
        );
        expect(answer.columns.unknown).toEqual(['Favourite colour']);
        expect(answer.columns.ignored).toEqual(['Duration (Days)']);
        expect(answer.summary).toEqual({ total: 3, create: 2, update: 1, withErrors: 1, skip: 0, withWarnings: 0 });
        // row 4 has no name, an email that is not one and no departure date: the only things that block a new user
        expect(answer.rows.map((r) => [r.rowNumber, r.action, r.errors.length])).toEqual([[2, 'create', 0], [3, 'update', 0], [4, 'create', 3]]);
        expect(answer.rows[2]!.autoFilled).toEqual(['position', 'attendanceMode', 'onboardDate']);
        expect(answer.missing).toBeUndefined(); // no user type: no missing list
        expect(answer.rows[0]!.values).toMatchObject({ userId: 'BS1001', position: 'BACKEND', onboardDate: '2026-12-01', departureDate: '2027-06-30', teams: [TEAM_ALPHA] });
        expect(answer.rows[1]!.current).toMatchObject({ userId: 'BS2001', name: 'Test User Two', teams: [TEAM_ALPHA] });
        expect(JSON.stringify(answer)).not.toContain('"plan"');

        expect(db.prisma.$transaction).not.toHaveBeenCalled();
        expect(db.outside).toEqual([]);
        expect(db.committed).toEqual([]);
    });

    it('is for a PM of the workspace: anyone else is refused before the file is read', async () => {
        const { service, provisioning } = build();
        (provisioning.requireActorPm as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new ForbiddenException('Only a PM of this workspace can create accounts.'));
        await expect(service.preview({ ...ACTOR, role: 'USER' as never }, csv('this is not read'))).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('looks up the rows with a few queries, however many rows there are', async () => {
        const db = fake();
        const { service } = build(db);
        const lines = Array.from({ length: 1200 }, (_, i) => `BS${1000 + i},Test User ${i},test.u${i}@example.com`);
        const answer = await service.preview(ACTOR, csv(`Employee ID,Name,Email\n${lines.join('\n')}\n`));
        expect(answer.summary.total).toBe(1200);
        expect(db.prisma.user.findMany).toHaveBeenCalledTimes(3); // 500 + 500 + 200 ids
        expect(db.prisma.pm.findMany).toHaveBeenCalledTimes(3);
        expect(db.prisma.$queryRaw).toHaveBeenCalledTimes(3);
        expect(db.prisma.team.findMany).toHaveBeenCalledTimes(1);
    });
});

describe('preview: a user type (the monthly upload)', () => {
    const people = () => [
        storedUser({ userId: 'BS3001', name: 'Test Rnd One', email: 'rnd.one@example.com', resource: 'CENTRAL_RND', billType: 'BILLED', sbu: 'SBU-1', nonBilledSince: new Date('2026-10-05T00:00:00Z') }),
        storedUser({ userId: 'BS3002', name: 'Test Rnd Two', email: 'rnd.two@example.com', resource: 'CENTRAL_RND' }),
        storedUser({ userId: 'BS3003', name: 'Test Rnd Archived', email: 'rnd.three@example.com', resource: 'CENTRAL_RND', archivedAt: new Date('2026-11-01T00:00:00Z') }),
        storedUser({ userId: 'BS3004', name: 'Test Rnd Other Workspace', email: 'rnd.four@example.com', resource: 'CENTRAL_RND', workspaceId: 'ws-2' }),
        storedUser({ userId: 'BS2001', resource: 'TRAINEE' }),
    ];

    it('lists the ACTIVE users of that type in this workspace who are not in the file, and nobody else', async () => {
        const { service } = build(fake({ users: people() }));
        const answer = await service.preview(ACTOR, csv('Employee ID,Employee Name,Email\nBS3001,Test Rnd One,rnd.one@example.com\n'), 'CENTRAL_RND');
        // BS3001 is in the file; BS3003 is archived; BS3004 is in another workspace; BS2001 is a trainee
        expect(answer.missing).toEqual([{ userId: 'BS3002', name: 'Test Rnd Two', email: 'rnd.two@example.com', billType: null, sbu: null, nonBilledSince: null }]);
        // nothing is archived by looking
    });

    it('a trainee is never in the missing list of a Central RND upload, and a Central RND user is never in the missing list of a trainee upload', async () => {
        const { service } = build(fake({ users: people() }));
        const rnd = await service.preview(ACTOR, csv('Employee ID,Employee Name,Email\nBS9999,Test New,test.new@example.com\n'), 'CENTRAL_RND');
        expect(rnd.missing!.map((m) => m.userId)).toEqual(['BS3001', 'BS3002']);
        const trainee = await service.preview(ACTOR, csv('Employee ID,Employee Name,Email\nBS9999,Test New,test.new@example.com\n'), 'TRAINEE');
        expect(trainee.missing!.map((m) => m.userId)).toEqual(['BS2001']);
    });

    it('shows the billing details of a missing user, and the date as a day', async () => {
        const { service } = build(fake({ users: people() }));
        const answer = await service.preview(ACTOR, csv('Employee ID,Employee Name,Email\nBS9999,Test New,test.new@example.com\n'), 'CENTRAL_RND');
        expect(answer.missing![0]).toEqual({ userId: 'BS3001', name: 'Test Rnd One', email: 'rnd.one@example.com', billType: 'BILLED', sbu: 'SBU-1', nonBilledSince: '2026-10-05' });
    });

    it('an empty User Type cell is the chosen type: a new row has no departure date to ask for (Central RND)', async () => {
        const { service } = build(fake());
        const answer = await service.preview(ACTOR, csv('Employee ID,Employee Name,Email\nBS9999,Test New,test.new@example.com\n'), 'CENTRAL_RND');
        expect(answer.rows[0]!.errors).toEqual([]); // a trainee would be asked for a departure date
        expect(answer.rows[0]!.values.resource).toBeNull(); // `values` is what the file says; the type is the one chosen
        expect(answer.rows[0]!.autoFilled).toEqual(['position', 'attendanceMode', 'onboardDate']);
        expect(answer.summary).toMatchObject({ create: 1, withErrors: 0 });
    });

    it('without a user type an empty cell is a trainee, who needs a departure date, and there is no missing list', async () => {
        const { service } = build(fake({ users: people() }));
        const answer = await service.preview(ACTOR, csv('Employee ID,Employee Name,Email\nBS9999,Test New,test.new@example.com\n'));
        expect(answer.missing).toBeUndefined();
        expect(answer.rows[0]!.errors.map((e) => e.field)).toEqual(['departureDate']);
    });

    it('a row with no Employee ID is skipped with the reason, and does not hide anyone from the missing list', async () => {
        const { service } = build(fake({ users: people() }));
        const answer = await service.preview(ACTOR, csv('Employee ID,Employee Name,Email\n,Test Nobody,test.nobody@example.com\nBS3001,Test Rnd One,rnd.one@example.com\n'), 'CENTRAL_RND');
        expect(answer.rows[0]!.action).toBe('skip');
        expect(answer.rows[0]!.warnings).toHaveLength(1);
        expect(answer.summary).toMatchObject({ skip: 1, withWarnings: 1, withErrors: 0 });
        expect(answer.missing!.map((m) => m.userId)).toEqual(['BS3002']);
    });
});

describe('save: a row with a problem', () => {
    it('answers 400 with every row that has a problem and writes nothing: no transaction, no password, no email', async () => {
        const db = fake({ users: [storedUser()] });
        const { service, send } = build(db);
        const error = await service
            .save(ACTOR, { rows: [NEW_ROW(1), NEW_ROW(2, { email: 'broken', rowNumber: 9 }), NEW_ROW(3, { name: '', rowNumber: 11 }), { rowNumber: 12, userId: 'BS2001', notes: 'n'.repeat(2001) }] })
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BadRequestException);
        const body = (error as BadRequestException).getResponse() as { rows: { rowNumber: number; errors: { field: string; message: string }[] }[]; message: string };
        expect(body.rows).toEqual([
            { rowNumber: 9, errors: [{ field: 'email', message: 'Enter a valid email address.' }] },
            { rowNumber: 11, errors: [{ field: 'name', message: 'Name is required.' }] },
        ]); // the long note of the update (row 12) is only a warning
        expect(body.message).toBe('Some rows still have problems. Nothing was saved.');
        expect(db.prisma.$transaction).not.toHaveBeenCalled();
        expect(db.outside).toEqual([]);
        expect(db.committed).toEqual([]);
        expect(send).not.toHaveBeenCalled();
        expect(order).not.toContain('hash');
    });
});

describe('save: every row is fine', () => {
    const rows = () => [
        NEW_ROW(1, { teamIds: ['team-alpha', 'team-beta'], resource: 'CENTRAL_RND', departureDate: null, plannedStatus: 'Next project', nonBilledSince: '2026-12-01' }),
        NEW_ROW(2, { position: 'OTHER', customPosition: 'Data Scientist' }),
        { rowNumber: 5, userId: 'BS2001', name: 'Renamed User', plannedStatus: 'Moves in March', teamIds: ['team-beta'] },
    ];

    it('writes everything in one transaction, with the actor as owner, and answers with the counts and no password', async () => {
        const db = fake({ users: [storedUser()] });
        const { service, send } = build(db);
        const lines = listen();
        const answer = await service.save(ACTOR, { rows: rows() });

        expect(db.prisma.$transaction).toHaveBeenCalledTimes(1);
        expect((db.prisma.$transaction.mock.calls[0] as unknown[])[1]).toEqual({ timeout: 120_000, maxWait: 10_000 });
        expect(db.outside).toEqual([]);
        expect(answer).toEqual({ created: 2, updated: 1, skipped: 0, archived: 0, emailNotSent: [] });

        const ops = db.committed.map((c) => c.op);
        expect(ops[0]).toBe('lock');
        expect(db.committed[0]!.args).toEqual(['BS1001', 'BS1002']);
        expect(ops).toEqual(['lock', 'user.createMany', 'membership.createMany', 'credential.createMany', 'notification.createMany', 'user.update', 'membership.createMany']);

        const users = (db.committed.find((c) => c.op === 'user.createMany')!.args as { data: Row[] }).data;
        expect(users).toHaveLength(2);
        expect(users[0]).toMatchObject({ userId: 'BS1001', workspaceId: 'ws-1', pmId: 'PM001', resource: 'CENTRAL_RND', autoFilledFields: [], mustChangePassword: true, emailVerified: true, departureDate: null, plannedStatus: 'Next project', nonBilledSince: new Date('2026-12-01T00:00:00Z'), email: 'test.user1@example.com' });
        expect(users[1]).toMatchObject({ userId: 'BS1002', position: 'OTHER', customPosition: 'Data Scientist', departureDate: new Date('2027-06-30T00:00:00Z') });
        const memberships = db.committed.filter((c) => c.op === 'membership.createMany').map((c) => (c.args as { data: Row[] }).data);
        expect(memberships[0]).toEqual([
            { workspaceId: 'ws-1', teamId: 'team-alpha', userId: 'BS1001' },
            { workspaceId: 'ws-1', teamId: 'team-beta', userId: 'BS1001' },
        ]);
        expect(memberships[1]).toEqual([{ workspaceId: 'ws-1', teamId: 'team-beta', userId: 'BS2001' }]);
        const notices = (db.committed.find((c) => c.op === 'notification.createMany')!.args as { data: Row[] }).data;
        expect(notices[0]).toMatchObject({ workspaceId: 'ws-1', userId: 'BS1001', category: 'Account security', title: 'Your account was created', link: '/change-password' });
        expect(notices[0]!.message).toBe('Your account was created by PM001. Sign in with your user ID and temporary password, then choose a new password.');

        // the update changes only what the row filled
        expect(db.committed.find((c) => c.op === 'user.update')!.args).toEqual({ where: { userId: 'BS2001' }, data: { name: 'Renamed User', plannedStatus: 'Moves in March' } });

        expect(lines.find((l) => l.includes('security_event=users_imported'))).toBe('security_event=users_imported created=2 updated=1 skipped=0 archived=0 by=PM001 workspace=ws-1');
        expect(send).toHaveBeenCalledTimes(2);
    });

    it('hashes the passwords before the transaction opens, and stores only a hash that matches the password in the email', async () => {
        const db = fake({ users: [storedUser()] });
        const { service, send } = build(db);
        await service.save(ACTOR, { rows: rows() });
        expect(order).toEqual(['hash', 'hash', 'transaction']);

        const stored = (db.committed.find((c) => c.op === 'credential.createMany')!.args as { data: { userId: string; passwordHash: string; workspaceId: string }[] }).data;
        expect(stored.map((c) => c.userId)).toEqual(['BS1001', 'BS1002']);
        const sent = mails(send);
        for (const message of sent) {
            const password = passwordIn(message);
            const owner = stored.find((c) => message.text.includes(`Account ID: ${c.userId}`))!;
            expect(await verifyPassword(password, owner.passwordHash)).toBe(true);
            expect(owner.passwordHash).not.toContain(password);
            expect(password.length).toBeGreaterThanOrEqual(12);
        }
        expect(new Set(sent.map(passwordIn)).size).toBe(2); // every user gets their own
    });

    it('sends each new user the Add user email, with their details', async () => {
        const { service, send } = build(fake({ users: [storedUser()] }));
        await service.save(ACTOR, { rows: rows() });
        const [first, second] = mails(send).sort((a, b) => a.to.localeCompare(b.to));
        expect(first).toMatchObject({ to: 'test.user1@example.com', subject: 'Your BS23 Training Workspace account' });
        expect(first!.text).toContain('PM001 created an account for you.');
        expect(first!.text).toContain('Account ID: BS1001');
        expect(first!.text).toContain('Sign in at: http://localhost:3000/login');
        expect(first!.text).toContain('Team: Team Alpha, Team Beta');
        expect(first!.text).toContain('Resource: Central RND');
        expect(first!.text).toContain('Departure date: Not set');
        expect(second!.text).toContain('Position: Data Scientist');
        expect(second!.text).toContain('Team: Not assigned yet');
        // the existing user is not emailed
        expect(mails(send).some((m) => m.to === 'test.two@example.com')).toBe(false);
    });

    it('never puts a temporary password in the answer, a log line, a thrown error or a write', async () => {
        const db = fake({ users: [storedUser()] });
        const { service, send } = build(db);
        const lines = listen();
        const answer = await service.save(ACTOR, { rows: rows() });
        const passwords = mails(send).map(passwordIn);
        const everything = JSON.stringify({ answer, lines, writes: db.committed.filter((c) => c.op !== 'credential.createMany') });
        for (const password of passwords) expect(everything).not.toContain(password);
        // no name or email in a log line either
        expect(lines.join('\n')).not.toMatch(/example\.com|Test User/);
    });

    it('lists the users whose email was not sent, and the users stay', async () => {
        const send = vi.fn(async (message: { to: string }) => {
            if (message.to === 'test.user1@example.com') return { delivered: false, transport: 'disabled' };
            if (message.to === 'test.user2@example.com') throw new Error('provider down');
            return { delivered: true, transport: 'brevo' };
        });
        const db = fake({ users: [storedUser()] });
        const { service } = build(db, send);
        const lines = listen();
        const answer = await service.save(ACTOR, { rows: [...rows(), NEW_ROW(3)] });
        expect(answer).toEqual({
            created: 3,
            updated: 1,
            skipped: 0,
            archived: 0,
            emailNotSent: [
                { userId: 'BS1001', name: 'Test User 1' },
                { userId: 'BS1002', name: 'Test User 2' },
            ],
        });
        expect(db.committed.some((c) => c.op === 'user.createMany')).toBe(true);
        expect(lines.some((l) => l.includes('security_event=import_account_mail account=BS1001 delivered=false transport=disabled'))).toBe(true);
        expect(lines.some((l) => l.includes('security_event=import_account_mail account=BS1002 delivered=false reason=exception'))).toBe(true);
        expect(lines.some((l) => l.includes('security_event=import_account_mail account=BS1003 delivered=true transport=brevo'))).toBe(true);
        expect(lines.some((l) => l.includes('password_reset_mail') || l.includes('kind='))).toBe(false);
    });

    it('sends at most five emails at a time', async () => {
        let running = 0;
        let peak = 0;
        const send = vi.fn(async () => {
            running += 1;
            peak = Math.max(peak, running);
            await new Promise((resolve) => setTimeout(resolve, 5));
            running -= 1;
            return { delivered: true, transport: 'brevo' };
        });
        const { service } = build(fake(), send);
        await service.save(ACTOR, { rows: Array.from({ length: 23 }, (_, i) => NEW_ROW(i + 1)) });
        expect(send).toHaveBeenCalledTimes(23);
        expect(peak).toBe(5);
    });

    it('rejoins a team the user had left and never removes the user from a team', async () => {
        const db = fake({
            users: [storedUser(), storedUser({ userId: 'BS2002', email: 'test.three@example.com', memberships: [] })],
            memberships: [{ userId: 'BS2001', teamId: 'team-beta', leftAt: new Date('2026-10-01') }, { userId: 'BS2001', teamId: 'team-alpha', leftAt: null }],
        });
        const { service } = build(db);
        await service.save(ACTOR, { rows: [{ rowNumber: 2, userId: 'BS2001', teamIds: ['team-beta', 'team-alpha'] }, { rowNumber: 3, userId: 'BS2002', teamIds: ['team-alpha'] }] });
        const ops = db.committed.map((c) => [c.op, c.args]);
        expect(ops).toContainEqual(['membership.updateMany', { where: { teamId: 'team-beta', userId: { in: ['BS2001'] }, leftAt: { not: null } }, data: { leftAt: null } }]);
        expect(ops).toContainEqual(['membership.createMany', { data: [{ workspaceId: 'ws-1', teamId: 'team-alpha', userId: 'BS2002' }] }]);
        // the only write to a membership that has a date is the one that clears it
        for (const [op, args] of ops) if (op === 'membership.updateMany') expect((args as { data: unknown }).data).toEqual({ leftAt: null });
    });

    it('takes the owner and the workspace from the actor, never from the rows', async () => {
        const db = fake();
        const { service } = build(db);
        await service.save(ACTOR, { rows: [{ ...NEW_ROW(1), workspaceId: 'ws-evil', pmId: 'PM999', mustChangePassword: false } as never] });
        const [user] = (db.committed.find((c) => c.op === 'user.createMany')!.args as { data: Row[] }).data;
        expect(user).toMatchObject({ workspaceId: 'ws-1', pmId: 'PM001', mustChangePassword: true });
    });

    it('saves a large file in chunks of at most 500 rows', async () => {
        fast.hash = true;
        const db = fake();
        const { service } = build(db);
        const answer = await service.save(ACTOR, { rows: Array.from({ length: 1200 }, (_, i) => NEW_ROW(i + 1, { userId: `BS${1000 + i}`, email: `test.u${i}@example.com` })) });
        expect(answer.created).toBe(1200);
        const sizes = (op: string) => db.committed.filter((c) => c.op === op).map((c) => (c.args as { data: unknown[] }).data.length);
        expect(sizes('user.createMany')).toEqual([500, 500, 200]);
        expect(sizes('credential.createMany')).toEqual([500, 500, 200]);
        expect(sizes('notification.createMany')).toEqual([500, 500, 200]);
        expect(db.committed.filter((c) => c.op === 'lock')).toHaveLength(1);
    });
});

describe('save: the PR #76 request and answer shapes (the screen now on develop)', () => {
    it('a request with only rows, no user type, no decision and no archive, saves as before, and the answer only gained fields', async () => {
        const db = fake({ users: [storedUser()] });
        const { service } = build(db);
        const answer = await service.save(ACTOR, {
            rows: [NEW_ROW(1), { rowNumber: 5, userId: 'BS2001', name: 'Renamed User' }],
        });
        expect(answer).toEqual({ created: 1, updated: 1, skipped: 0, archived: 0, emailNotSent: [] });
        expect(answer).toMatchObject({ created: 1, updated: 1, emailNotSent: [] }); // the three fields the screen reads are still there
        expect(db.committed.map((c) => c.op)).toEqual(['lock', 'user.createMany', 'credential.createMany', 'notification.createMany', 'user.update']);
        expect(db.committed.some((c) => c.op === 'user.updateMany' || c.op === 'feedbackVersion.create')).toBe(false); // nobody is archived
    });

    it('the preview of a file with no user type has the same keys as before, and only gained fields', async () => {
        const { service } = build(fake());
        const answer = await service.preview(ACTOR, csv(`${HEAD}\nBS1001,Test User One,test.one@example.com,Backend,Online,Trainee,01/12/2026,30/06/2027,Team Alpha\n`));
        expect(Object.keys(answer).sort()).toEqual(['columns', 'rows', 'summary']);
        expect(Object.keys(answer.rows[0]!).sort()).toEqual(['action', 'autoFilled', 'errors', 'rowNumber', 'values', 'warnings'].sort());
        expect(answer.summary).toEqual({ total: 1, create: 1, update: 0, withErrors: 0, skip: 0, withWarnings: 0 });
        expect(answer.rows[0]!.autoFilled).toEqual([]);
        expect(answer.rows[0]!.warnings).toEqual([]);
    });
});

describe('save: a row the PM skips, and a row the rules skip', () => {
    it('decision "skip" is not checked and not saved: it is counted, and the other rows are saved', async () => {
        const db = fake();
        const { service, send } = build(db);
        // the skipped row has an email that is not one: it would block a row that is added
        const answer = await service.save(ACTOR, { rows: [NEW_ROW(1), NEW_ROW(2, { email: 'broken', decision: 'skip' }), NEW_ROW(3, { decision: 'add' })] });
        expect(answer).toEqual({ created: 2, updated: 0, skipped: 1, archived: 0, emailNotSent: [] });
        const users = (db.committed.find((c) => c.op === 'user.createMany')!.args as { data: Row[] }).data;
        expect(users.map((u) => u.userId)).toEqual(['BS1001', 'BS1003']);
        expect(send).toHaveBeenCalledTimes(2);
    });

    it('a skipped row does not make its Employee ID or email count as a duplicate', async () => {
        const db = fake();
        const { service } = build(db);
        const answer = await service.save(ACTOR, { rows: [NEW_ROW(1), NEW_ROW(2, { userId: 'BS1001', email: 'test.user1@example.com', decision: 'skip' })] });
        expect(answer).toMatchObject({ created: 1, skipped: 1 });
    });

    it('a row with no Employee ID is skipped by the rules, with no error, and an archived user is not written to', async () => {
        const db = fake({ users: [storedUser({ userId: 'BS2001', archivedAt: new Date('2026-11-01T00:00:00Z') })] });
        const { service } = build(db);
        const answer = await service.save(ACTOR, { rows: [NEW_ROW(1), { rowNumber: 4, userId: '', name: 'Test Nobody', email: 'test.nobody@example.com' }, { rowNumber: 5, userId: 'BS2001', name: 'Changed Name' }] });
        expect(answer).toEqual({ created: 1, updated: 0, skipped: 2, archived: 0, emailNotSent: [] });
        expect(db.committed.some((c) => c.op === 'user.update')).toBe(false);
    });

    it('a new user gets the defaults, and the fields that got one are written to autoFilledFields', async () => {
        const db = fake();
        const { service } = build(db);
        await service.save(ACTOR, { userType: 'CENTRAL_RND', rows: [{ rowNumber: 2, userId: 'BS1001', name: 'Test Rnd New', email: 'rnd.new@example.com' }] });
        const [user] = (db.committed.find((c) => c.op === 'user.createMany')!.args as { data: Row[] }).data;
        expect(user).toMatchObject({
            resource: 'CENTRAL_RND',
            position: 'OTHER',
            attendanceMode: 'PHYSICAL',
            onboardDate: orgToday(),
            departureDate: null,
            autoFilledFields: ['position', 'attendanceMode', 'onboardDate'],
        });
    });

    it('an update that fills a field the upload had defaulted removes that field from autoFilledFields; an empty cell changes nothing', async () => {
        const db = fake({ users: [storedUser({ userId: 'BS3001', resource: 'CENTRAL_RND', position: 'OTHER', customPosition: 'Not set', attendanceMode: 'PHYSICAL', autoFilledFields: ['position', 'attendanceMode', 'onboardDate'] })] });
        const { service } = build(db);
        await service.save(ACTOR, { userType: 'CENTRAL_RND', rows: [{ rowNumber: 2, userId: 'BS3001', position: 'BACKEND', attendanceMode: 'ONLINE', onboardDate: '2026-11-15' }] });
        const update = db.committed.find((c) => c.op === 'user.update')!.args as { data: Row };
        expect(update.data.autoFilledFields).toEqual([]);

        const second = fake({ users: [storedUser({ userId: 'BS3001', resource: 'CENTRAL_RND', position: 'OTHER', customPosition: 'Not set', attendanceMode: 'PHYSICAL', autoFilledFields: ['position', 'attendanceMode', 'onboardDate'] })] });
        await build(second).service.save(ACTOR, { userType: 'CENTRAL_RND', rows: [{ rowNumber: 2, userId: 'BS3001', attendanceMode: 'ONLINE' }] });
        const partly = second.committed.find((c) => c.op === 'user.update')!.args as { data: Row };
        expect(partly.data.autoFilledFields).toEqual(['position', 'onboardDate']);

        const third = fake({ users: [storedUser({ userId: 'BS3001', resource: 'CENTRAL_RND', autoFilledFields: ['position'] })] });
        await build(third).service.save(ACTOR, { userType: 'CENTRAL_RND', rows: [{ rowNumber: 2, userId: 'BS3001', name: 'Only A Name' }] });
        const none = third.committed.find((c) => c.op === 'user.update')!.args as { data: Row };
        expect(none.data).not.toHaveProperty('autoFilledFields'); // nothing was filled, so the mark stays
    });
});

describe('save: archive the users missing from the file', () => {
    const rnd = (n: number, over: Row = {}) => storedUser({ userId: `BS300${n}`, name: `Test Rnd ${n}`, email: `rnd.${n}@example.com`, resource: 'CENTRAL_RND', ...over });
    const archive = (userIds: string[], over: Row = {}) => ({ userIds, reason: 'LEFT_COMPANY', note: 'Not in the January list.', ...over }) as never;
    const file = () => [{ rowNumber: 2, userId: 'BS3001', name: 'Test Rnd 1' }];

    it('archives each chosen user in the SAME transaction as the rows, with the same writes as Archive user', async () => {
        const db = fake({ users: [rnd(1), rnd(2), rnd(3)] });
        const { service } = build(db);
        const answer = await service.save(ACTOR, { userType: 'CENTRAL_RND', rows: file(), archive: archive(['BS3003', 'BS3002']) });
        expect(db.prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(db.outside).toEqual([]);
        expect(answer).toMatchObject({ created: 0, updated: 1, skipped: 0, archived: 2 });

        const ops = db.committed.map((c) => c.op);
        expect(ops).toEqual(['user.update', 'user.updateMany', 'feedbackVersion.create', 'user.updateMany', 'feedbackVersion.create']); // the rows first, then the archives
        const archives = db.committed.filter((c) => c.op === 'user.updateMany').map((c) => c.args as { where: Row; data: Row });
        expect(archives.map((a) => a.where.userId)).toEqual(['BS3002', 'BS3003']); // one fixed order
        expect(archives[0]!.where).toEqual({ userId: 'BS3002', workspaceId: 'ws-1', archivedAt: null, resource: 'CENTRAL_RND' });
        expect(archives[0]!.data.archivedAt).toBeInstanceOf(Date);
        const history = db.committed.filter((c) => c.op === 'feedbackVersion.create').map((c) => (c.args as { data: Row }).data);
        expect(history[0]).toMatchObject({ authorId: 'PM001', version: 3 });
        expect(history[0]).toMatchObject({ workspaceId: 'ws-1', userId: 'BS3002' });
        expect(history[0]!.text).toBe('[System] Archived - Left the company. Not in the January list.');
        expect(history[1]).toMatchObject({ userId: 'BS3003' });
    });

    it('does not archive anybody that is not asked for: no archive, no archive writes', async () => {
        const db = fake({ users: [rnd(1), rnd(2)] });
        const { service } = build(db);
        const answer = await service.save(ACTOR, { userType: 'CENTRAL_RND', rows: file(), archive: { userIds: [], reason: 'LEFT_COMPANY', note: '' } as never });
        expect(answer).toMatchObject({ archived: 0 });
        expect(db.committed.some((c) => c.op === 'user.updateMany')).toBe(false);
    });

    it.each([
        ['a user that is in the file', ['BS3001'], 'BS3001 is in the file, so it cannot be archived.'],
        ['a trainee, when the file is Central RND', ['BS2001'], 'BS2001 is not an active Central RND user of this workspace, so it cannot be archived.'],
        ['a user that does not exist', ['BS0000'], 'BS0000 is not an active Central RND user of this workspace, so it cannot be archived.'],
        ['an archived user', ['BS3004'], 'BS3004 is not an active Central RND user of this workspace, so it cannot be archived.'],
        ['a user of another workspace', ['BS3005'], 'BS3005 is not an active Central RND user of this workspace, so it cannot be archived.'],
    ])('answers 400 naming the user for %s, and nothing is saved', async (_name, ids, message) => {
        const db = fake({ users: [rnd(1), rnd(2), rnd(4, { archivedAt: new Date('2026-11-01T00:00:00Z') }), rnd(5, { workspaceId: 'ws-2' }), storedUser()] });
        const { service, send } = build(db);
        const error = await service.save(ACTOR, { userType: 'CENTRAL_RND', rows: [...file(), NEW_ROW(9)], archive: archive(ids) }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as Error).message).toBe(message);
        // The answer names the refusal in a field, so the screen does not have to read the words.
        expect((error as BadRequestException).getResponse()).toMatchObject({ statusCode: 400, message, code: 'IMPORT_ARCHIVE_TARGET' });
        expect(db.prisma.$transaction).not.toHaveBeenCalled();
        expect(db.committed).toEqual([]);
        expect(send).not.toHaveBeenCalled();
    });

    it('answers 400 when users are archived without the user type of the file, and when the reason or the note is missing', async () => {
        const db = fake({ users: [rnd(1), rnd(2)] });
        const { service } = build(db);
        const noType = await service.save(ACTOR, { rows: file(), archive: archive(['BS3002']) }).catch((e: unknown) => e);
        expect((noType as Error).message).toBe('Choose the user type of the file before archiving users.');
        // Only a refused archive target carries the code; a missing type, reason or note is a plain 400.
        expect((noType as BadRequestException).getResponse()).not.toHaveProperty('code');
        const noNote = await service.save(ACTOR, { userType: 'CENTRAL_RND', rows: file(), archive: archive(['BS3002'], { note: '  ' }) }).catch((e: unknown) => e);
        expect(noNote).toBeInstanceOf(BadRequestException);
        expect((noNote as Error).message).toBe('Write a note: why is this user archived?');
        const noReason = await service.save(ACTOR, { userType: 'CENTRAL_RND', rows: file(), archive: archive(['BS3002'], { reason: undefined }) }).catch((e: unknown) => e);
        expect((noReason as Error).message).toBe('Choose a reason.');
        expect(db.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a row with a problem stops the archives too: nothing is saved', async () => {
        const db = fake({ users: [rnd(1), rnd(2)] });
        const { service } = build(db);
        await expect(service.save(ACTOR, { userType: 'CENTRAL_RND', rows: [...file(), NEW_ROW(9, { email: 'broken' })], archive: archive(['BS3002']) })).rejects.toBeInstanceOf(BadRequestException);
        expect(db.prisma.$transaction).not.toHaveBeenCalled();
        expect(db.committed).toEqual([]);
    });

    it('rolls back the users AND the archives together when an archive write fails', async () => {
        const db = fake({ users: [rnd(1), rnd(2)] });
        db.failOn.op = 'feedbackVersion.create';
        db.failOn.error = new Error('history write failed');
        const { service, send } = build(db);
        const error = await service.save(ACTOR, { userType: 'CENTRAL_RND', rows: [NEW_ROW(9, { resource: 'CENTRAL_RND', departureDate: null }), ...file()], archive: archive(['BS3002']) }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(InternalServerErrorException);
        expect(db.committed).toEqual([]);
        expect(send).not.toHaveBeenCalled();
    });

    it('a user archived by somebody else since the check stops the whole save with a 409', async () => {
        const db = fake({ users: [rnd(1), rnd(2)] });
        db.counts['user.updateMany'] = 0; // the conditional write finds nobody to archive
        const { service, send } = build(db);
        const error = await service.save(ACTOR, { userType: 'CENTRAL_RND', rows: file(), archive: archive(['BS3002']) }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as Error).message).toContain('BS3002');
        expect(db.committed).toEqual([]);
        expect(send).not.toHaveBeenCalled();
    });

    it('writes the log line with the counts', async () => {
        const db = fake({ users: [rnd(1), rnd(2)] });
        const { service } = build(db);
        const lines = listen();
        await service.save(ACTOR, { userType: 'CENTRAL_RND', rows: [...file(), NEW_ROW(9, { decision: 'skip' })], archive: archive(['BS3002']) });
        expect(lines).toContain('security_event=users_imported created=0 updated=1 skipped=1 archived=1 by=PM001 workspace=ws-1');
    });
});

describe('save: the transaction', () => {
    it('rolls back the whole save when one write fails: nothing is committed, no email goes out, and the caller hears a fixed message', async () => {
        const db = fake();
        const secretish = 'test.leak@example.com';
        db.failOn.op = 'credential.createMany';
        db.failOn.error = new Error(`Invalid createMany invocation: data: [{ email: "${secretish}", passwordHash: "abcd:ef01" }]`);
        const { service, send } = build(db);
        const lines = listen();
        const error = await service.save(ACTOR, { rows: [NEW_ROW(1), NEW_ROW(2)] }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(InternalServerErrorException);
        expect((error as Error).message).toBe('The upload could not be saved. Nothing was saved.');
        expect(db.committed).toEqual([]);
        expect(db.outside).toEqual([]);
        expect(send).not.toHaveBeenCalled();
        expect(JSON.stringify([(error as InternalServerErrorException).getResponse(), lines])).not.toMatch(/test\.leak|passwordHash|abcd/);
        expect(lines).toContain('security_event=users_import_failed reason=error by=PM001 workspace=ws-1');
    });

    it('a unique-key clash that slips past the checks is a 409, and nothing is saved', async () => {
        const db = fake();
        db.failOn.op = 'user.createMany';
        db.failOn.error = Object.assign(new Error('Unique constraint failed on test.dup@example.com'), { code: 'P2002' });
        const { service, send } = build(db);
        const error = await service.save(ACTOR, { rows: [NEW_ROW(1)] }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect(JSON.stringify((error as ConflictException).getResponse())).not.toContain('test.dup');
        expect(db.committed).toEqual([]);
        expect(send).not.toHaveBeenCalled();
    });

    it('a trigger that refuses a duplicate email is a 409 as well', async () => {
        const db = fake();
        db.failOn.op = 'user.createMany';
        db.failOn.error = new Error('email test.one@example.com is already used by a PM');
        const { service } = build(db);
        await expect(service.save(ACTOR, { rows: [NEW_ROW(1)] })).rejects.toBeInstanceOf(ConflictException);
        expect(db.committed).toEqual([]);
    });

    it('checks again inside the transaction: an email taken since the first check stops the whole save with a 409 naming the row', async () => {
        const db = fake({ txOwners: [{ email: 'test.user2@example.com', id: 'BS7777' }] });
        const { service, send } = build(db);
        const error = await service.save(ACTOR, { rows: [NEW_ROW(1), NEW_ROW(2, { rowNumber: 8 })] }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).message).toBe('Row 8: Email is already used by another account. The data changed while saving, so nothing was saved. Check the file again.');
        expect(db.committed).toEqual([]);
        expect(send).not.toHaveBeenCalled();
    });

    it('checks again inside the transaction: an ID created since the first check is not written over', async () => {
        const db = fake({ txUsers: [storedUser({ userId: 'BS1001', email: 'someone.else@example.com' })] });
        const { service } = build(db);
        const error = await service.save(ACTOR, { rows: [NEW_ROW(1, { rowNumber: 4 })] }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).message).toContain('Row 4:');
        expect(db.committed).toEqual([]);
    });

    it('a service error that is already an answer (a 403) passes through unchanged', async () => {
        const { service, provisioning } = build();
        (provisioning.requireActorPm as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new ForbiddenException('Only a PM of this workspace can create accounts.'));
        await expect(service.save(ACTOR, { rows: [NEW_ROW(1)] })).rejects.toBeInstanceOf(ForbiddenException);
    });
});
