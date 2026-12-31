import {
    type ArchiveReason,
    type UserImportMissingUser,
    type UserImportMonthlyPreviewResponse,
    type UserImportPreviewRow,
    type UserImportRejection,
    type UserImportSaveRequest,
    type UserImportSaveResponse,
    type UserImportSummary,
    USER_IMPORT_ARCHIVE_TARGET_CODE,
} from '@bs23/contracts';
import { BadRequestException, ConflictException, HttpException, Inject, Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Prisma } from '../../../generated/prisma/client.js';
import type { UserResource } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { archiveUserInTransaction, checkArchiveInput } from '../../directory/user-archive-write.js';
import { newUserMailDetails, RESOURCE_LABEL, sendAccountCreatedMail } from '../account-created-mail.js';
import { AccountProvisioningService, type ProvisioningActor } from '../account-provisioning.service.js';
import { recordAccountNotices, SECURITY_CATEGORY } from '../account-notices.js';
import { orgToday } from '../account.js';
import { centralRndColumns, CENTRAL_RND_SELECT } from '../central-rnd-details.js';
import { normalizeEmail } from '../email.js';
import { webAppUrl } from '../identity-env.js';
import { logMailAttempt } from '../mail-log.js';
import { MailService, type MailResult } from '../mail.service.js';
import { hashPassword } from '../password.js';
import { generateTemporaryPassword, isEmailTriggerError, isUniqueViolation } from '../provisioning.js';
import { readImportFile, type UploadedImportFile } from './file-reader.js';
import { checkImportRows, type CheckedRow, type ExistingUser, type ImportContext, type ImportRowInput, type RowPlan } from './row-checker.js';

/** The reads a check needs; both the PrismaService and a transaction client have them. */
type Db = Pick<Prisma.TransactionClient, 'user' | 'pm' | 'team' | '$queryRaw'>;
type CreatePlan = Extract<RowPlan, { kind: 'create' }>;
type UpdatePlan = Extract<RowPlan, { kind: 'update' }>;

/** How many ids, emails or rows go into one query or one insert (the database allows about 32,000 values in one statement). */
const CHUNK = 500;
/** Account emails sent at the same time. */
const MAIL_PARALLEL = 5;
/** Passwords hashed at the same time (scrypt runs on the thread pool, so more than a few only waits). */
const HASH_PARALLEL = 8;
/** One upload may hold thousands of rows, so the save may take longer than the default 5 seconds of a transaction. */
const TRANSACTION_TIMEOUT_MS = 120_000;
const TRANSACTION_MAX_WAIT_MS = 10_000;

/** 400 for an archive target the save refuses. The `code` lets the screen recognise it without reading the words. */
const refusedArchiveTarget = (message: string): BadRequestException =>
    new BadRequestException({ statusCode: 400, error: 'Bad Request', message, code: USER_IMPORT_ARCHIVE_TARGET_CODE });

const chunks = <T>(items: readonly T[], size = CHUNK): T[][] => {
    const parts: T[][] = [];
    for (let i = 0; i < items.length; i += size) parts.push(items.slice(i, i + size));
    return parts;
};

/** Runs `work` for every item, at most `limit` at a time. */
async function inParallel<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
    let next = 0;
    const worker = async () => {
        while (next < items.length) await work(items[next++]!);
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

const idOf = (value: string | null | undefined) => (typeof value === 'string' ? value.trim().toUpperCase() : '');
const emailOf = (value: string | null | undefined) => (typeof value === 'string' ? normalizeEmail(value) : '');
const day = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);

/**
 * The user upload (an .xlsx or .csv of users), in two steps.
 *
 * `preview` reads the file and answers with every row and every problem; it writes nothing. `save` checks the rows the screen sends
 * back with the same checker, and if any row still has a problem it answers 400 and writes nothing. Otherwise every row is written in
 * ONE transaction: new users get the same account (User, memberships, Credential, notice) as Add user, existing users are updated.
 * The account emails go out after the commit, best effort. The temporary passwords are made on the server, hashed before the
 * transaction and held only in memory until the emails are sent: they are never in an answer, a log line, an error or the database
 * (only the hash is).
 */
@Injectable()
export class UserImportService {
    private readonly logger = new Logger('Security');

    constructor(
        @Inject(PrismaService) private readonly prisma: PrismaService,
        @Inject(ConfigService) private readonly config: ConfigService,
        @Inject(MailService) private readonly mail: MailService,
        @Inject(AccountProvisioningService) private readonly provisioning: AccountProvisioningService,
    ) { }

    async preview(actor: ProvisioningActor, file: UploadedImportFile, userType: UserResource | null = null): Promise<UserImportMonthlyPreviewResponse> {
        const pm = await this.provisioning.requireActorPm(actor);
        const { columns, rows: read } = await readImportFile(file);
        const inputs: ImportRowInput[] = read.map(({ rowNumber, cells }) => ({ rowNumber, fromFile: true, ...cells, teamNames: cells.teams }));
        const checked = checkImportRows(inputs, await this.loadContext(this.prisma, pm.workspaceId, inputs, userType));

        const rows: UserImportPreviewRow[] = checked.map(({ plan: _plan, ...row }) => row);
        const summary: UserImportSummary = {
            total: checked.length,
            create: checked.filter((row) => row.action === 'create').length,
            update: checked.filter((row) => row.action === 'update').length,
            withErrors: checked.filter((row) => row.errors.length > 0).length,
            skip: checked.filter((row) => row.action === 'skip').length,
            withWarnings: checked.filter((row) => row.warnings.length > 0).length,
        };
        // With a user type the PM also hears who is missing from this month's file. Nothing happens to them unless the save asks.
        const missing = userType ? await this.missingUsers(pm.workspaceId, userType, inputs) : undefined;
        return { columns, rows, summary, ...(missing ? { missing } : {}) };
    }

    async save(actor: ProvisioningActor, request: UserImportSaveRequest): Promise<UserImportSaveResponse> {
        const pm = await this.provisioning.requireActorPm(actor);
        const workspaceId = pm.workspaceId;
        const userType = request.userType ?? null;
        const archive = this.readArchive(request, userType);
        const inputs: ImportRowInput[] = request.rows.map(({ teamIds, ...row }) => ({ ...row, fromFile: false, teamIds }));

        // The first check, outside the transaction: a problem here costs nothing.
        const first = checkImportRows(inputs, await this.loadContext(this.prisma, workspaceId, inputs, userType));
        this.refuseProblems(first);
        if (archive) await this.refuseArchiveTargets(this.prisma, workspaceId, userType!, archive.userIds, inputs);

        // A temporary password for each new user, made and hashed BEFORE the transaction (scrypt is slow; the transaction stays short).
        const passwords = new Map<string, string>();
        const hashes = new Map<string, string>();
        await inParallel(first.map((row) => row.plan).filter((plan): plan is CreatePlan => plan?.kind === 'create'), HASH_PARALLEL, async (plan) => {
            const password = generateTemporaryPassword();
            passwords.set(plan.userId, password);
            hashes.set(plan.userId, await hashPassword(password));
        });

        let done: { plans: RowPlan[]; skipped: number; archived: number };
        try {
            done = await this.prisma.$transaction(
                async (tx) => {
                    await this.lockNewIds(tx, first);
                    // The same check again, now that the new IDs are locked: whatever changed since the first check stops the whole save.
                    const again = checkImportRows(inputs, await this.loadContext(tx, workspaceId, inputs, userType));
                    this.refuseChanges(first, again);
                    const checked = again.flatMap((row) => (row.plan ? [row.plan] : []));

                    await this.createUsers(tx, pm.pmId, workspaceId, checked.filter((plan): plan is CreatePlan => plan.kind === 'create'), hashes);
                    await this.updateUsers(tx, workspaceId, checked.filter((plan): plan is UpdatePlan => plan.kind === 'update'));
                    // The same write as Archive user, in this transaction: a failure anywhere rolls back the users and the archives together.
                    const archived = archive ? await this.archiveUsers(tx, pm.pmId, workspaceId, userType!, archive) : 0;
                    return { plans: checked, skipped: again.filter((row) => row.action === 'skip').length, archived };
                },
                { timeout: TRANSACTION_TIMEOUT_MS, maxWait: TRANSACTION_MAX_WAIT_MS },
            );
        } catch (error) {
            throw this.saveFailure(error, pm.pmId, workspaceId);
        }

        const created = done.plans.filter((plan): plan is CreatePlan => plan.kind === 'create');
        const updated = done.plans.length - created.length;
        this.logger.log(
            `security_event=users_imported created=${created.length} updated=${updated} skipped=${done.skipped} archived=${done.archived} by=${pm.pmId} workspace=${workspaceId}`,
        );

        const emailNotSent = await this.sendAccountEmails(pm.pmId, created, passwords);
        return { created: created.length, updated, skipped: done.skipped, archived: done.archived, emailNotSent };
    }

    /** The users to archive, checked for the shape of the request: a user type is needed, and the reason and note follow Archive user. */
    private readArchive(request: UserImportSaveRequest, userType: UserResource | null): { userIds: string[]; reason: ArchiveReason; note: string } | null {
        const archive = request.archive;
        const userIds = [...new Set((archive?.userIds ?? []).map(idOf).filter(Boolean))].sort();
        if (!archive || userIds.length === 0) return null;
        if (!userType) throw new BadRequestException('Choose the user type of the file before archiving users.');
        return { userIds, ...checkArchiveInput(archive.reason, archive.note) };
    }

    /** 400 naming the first user that cannot be archived: a user of the file, or not an active user of this type in this workspace. */
    private async refuseArchiveTargets(db: Db, workspaceId: string, userType: UserResource, userIds: readonly string[], rows: readonly { userId?: string | null }[]): Promise<void> {
        const inFile = new Set(rows.map((row) => idOf(row.userId)).filter(Boolean));
        for (const userId of userIds) {
            if (inFile.has(userId)) throw refusedArchiveTarget(`${userId} is in the file, so it cannot be archived.`);
        }
        const active = new Set<string>();
        for (const part of chunks(userIds)) {
            const found = await db.user.findMany({ where: { userId: { in: part }, workspaceId, resource: userType, archivedAt: null }, select: { userId: true } });
            for (const user of found) active.add(user.userId);
        }
        for (const userId of userIds) {
            if (!active.has(userId)) throw refusedArchiveTarget(`${userId} is not an active ${RESOURCE_LABEL[userType]} user of this workspace, so it cannot be archived.`);
        }
    }

    /** Archives each user the same way Archive user does, with the same reason and note. Returns how many. */
    private async archiveUsers(tx: Prisma.TransactionClient, pmId: string, workspaceId: string, userType: UserResource, archive: { userIds: readonly string[]; reason: ArchiveReason; note: string }): Promise<number> {
        const now = new Date();
        for (const userId of archive.userIds) {
            await archiveUserInTransaction(tx, { workspaceId, userId, authorId: pmId, reason: archive.reason, note: archive.note, now, onlyResource: userType });
        }
        return archive.userIds.length;
    }

    /** The active users of the PM's workspace of this type whose Employee ID is not in the file, by ID. */
    private async missingUsers(workspaceId: string, userType: UserResource, rows: readonly { userId?: string | null }[]): Promise<UserImportMissingUser[]> {
        const inFile = new Set(rows.map((row) => idOf(row.userId)).filter(Boolean));
        const active = await this.prisma.user.findMany({
            where: { workspaceId, resource: userType, archivedAt: null },
            orderBy: { userId: 'asc' },
            select: { userId: true, name: true, email: true, billType: true, sbu: true, nonBilledSince: true },
        });
        return active.filter((user) => !inFile.has(user.userId)).map((user) => ({ ...user, nonBilledSince: day(user.nonBilledSince) }));
    }

    /** 400 with every row that still has a problem; nothing was written. */
    private refuseProblems(checked: readonly CheckedRow[]): void {
        const rows = checked.filter((row) => row.errors.length > 0).map(({ rowNumber, errors }) => ({ rowNumber, errors }));
        if (rows.length === 0) return;
        const body: UserImportRejection = { statusCode: 400, error: 'Bad Request', message: 'Some rows still have problems. Nothing was saved.', rows };
        throw new BadRequestException(body);
    }

    /** 409 naming the row when the data changed between the first check and the locked check. Nothing was written. */
    private refuseChanges(first: readonly CheckedRow[], again: readonly CheckedRow[]): void {
        const changed = again.findIndex((row, i) => row.errors.length > 0 || row.action !== first[i]?.action);
        if (changed === -1) return;
        const row = again[changed]!;
        const why = row.errors[0]?.message ?? row.warnings[0]?.message ?? 'This ID is now used by another account.';
        throw new ConflictException(`Row ${row.rowNumber}: ${why} The data changed while saving, so nothing was saved. Check the file again.`);
    }

    /** The advisory lock Add user takes on an account ID, for every new ID at once and in one fixed order (so two uploads cannot deadlock). */
    private async lockNewIds(tx: Prisma.TransactionClient, checked: readonly CheckedRow[]): Promise<void> {
        const ids = checked.flatMap((row) => (row.plan?.kind === 'create' ? [row.plan.userId] : [])).sort();
        for (const part of chunks(ids, 2000)) {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('account-id:' || id)) FROM (SELECT id FROM unnest(${part}::text[]) AS t(id) ORDER BY id) AS ordered`;
        }
    }

    private async createUsers(tx: Prisma.TransactionClient, pmId: string, workspaceId: string, plans: readonly CreatePlan[], hashes: ReadonlyMap<string, string>): Promise<void> {
        for (const part of chunks(plans)) {
            await tx.user.createMany({
                data: part.map((plan) => ({
                    userId: plan.userId,
                    workspaceId,
                    name: plan.name,
                    email: plan.email,
                    resource: plan.resource,
                    pmId,
                    position: plan.position,
                    ...(plan.customPosition ? { customPosition: plan.customPosition } : {}),
                    attendanceMode: plan.attendanceMode,
                    onboardDate: plan.onboardDate,
                    departureDate: plan.departureDate,
                    ...centralRndColumns(plan.details),
                    autoFilledFields: plan.autoFilledFields,
                    mustChangePassword: true,
                    emailVerified: true,
                })),
            });
        }
        const memberships = plans.flatMap((plan) => plan.teams.map((team) => ({ workspaceId, teamId: team.id, userId: plan.userId })));
        for (const part of chunks(memberships)) await tx.membership.createMany({ data: part });
        for (const part of chunks(plans)) {
            await tx.credential.createMany({ data: part.map((plan) => ({ workspaceId, userId: plan.userId, passwordHash: hashes.get(plan.userId)! })) });
        }
        // The same notice Add user records for a new account.
        for (const part of chunks(plans)) {
            await recordAccountNotices(
                tx,
                part.map((plan) => ({
                    workspaceId,
                    account: { role: 'USER' as const, id: plan.userId },
                    notification: {
                        category: SECURITY_CATEGORY,
                        title: 'Your account was created',
                        message: `Your account was created by ${pmId}. Sign in with your user ID and temporary password, then choose a new password.`,
                        link: '/change-password',
                    },
                })),
            );
        }
    }

    private async updateUsers(tx: Prisma.TransactionClient, workspaceId: string, plans: readonly UpdatePlan[]): Promise<void> {
        for (const plan of plans) {
            const data = { ...plan.data, ...centralRndColumns(plan.details) };
            if (Object.keys(data).length > 0) await tx.user.update({ where: { userId: plan.userId }, data });
        }

        // The user joins every listed team and is never removed from one. A team they had left is joined again (`leftAt` cleared).
        const wanted = plans.flatMap((plan) => plan.teams.map((team) => ({ userId: plan.userId, teamId: team.id })));
        if (wanted.length === 0) return;
        const known = new Map<string, { leftAt: Date | null }>();
        for (const part of chunks([...new Set(wanted.map((pair) => pair.userId))])) {
            const rows = await tx.membership.findMany({ where: { userId: { in: part } }, select: { userId: true, teamId: true, leftAt: true } });
            for (const row of rows) known.set(`${row.userId}|${row.teamId}`, row);
        }
        const missing = wanted.filter((pair) => !known.has(`${pair.userId}|${pair.teamId}`));
        for (const part of chunks(missing)) await tx.membership.createMany({ data: part.map((pair) => ({ workspaceId, ...pair })) });
        const rejoin = new Map<string, string[]>();
        for (const pair of wanted) {
            if (known.get(`${pair.userId}|${pair.teamId}`)?.leftAt) rejoin.set(pair.teamId, [...(rejoin.get(pair.teamId) ?? []), pair.userId]);
        }
        for (const [teamId, userIds] of rejoin) {
            for (const part of chunks(userIds)) await tx.membership.updateMany({ where: { teamId, userId: { in: part }, leftAt: { not: null } }, data: { leftAt: null } });
        }
    }

    /**
     * The account email of Add user to every new user, at most MAIL_PARALLEL at a time. A failure is logged (no address, no password) and
     * listed in the answer; it never undoes the save.
     */
    private async sendAccountEmails(pmId: string, created: readonly CreatePlan[], passwords: ReadonlyMap<string, string>): Promise<{ userId: string; name: string }[]> {
        const notSent: { userId: string; name: string }[] = [];
        await inParallel(created, MAIL_PARALLEL, async (plan) => {
            let outcome: MailResult | 'exception' = 'exception';
            const recorder = {
                send: async (message: Parameters<MailService['send']>[0]) => {
                    try {
                        const result = await this.mail.send(message);
                        outcome = result;
                        return result;
                    } catch (error) {
                        outcome = 'exception';
                        throw error;
                    }
                },
            };
            const { emailSent } = await sendAccountCreatedMail(recorder, webAppUrl(this.config), {
                name: plan.name,
                email: plan.email,
                accountId: plan.userId,
                createdByPmId: pmId,
                temporaryPassword: passwords.get(plan.userId)!,
                details: newUserMailDetails({
                    teamNames: plan.teams.map((team) => team.name),
                    position: plan.position,
                    customPosition: plan.customPosition,
                    resource: plan.resource,
                    attendanceMode: plan.attendanceMode,
                    onboardDate: day(plan.onboardDate)!,
                    departureDate: day(plan.departureDate),
                }),
            });
            logMailAttempt(this.logger, plan.userId, outcome, undefined, 'import_account_mail');
            if (!emailSent) notSent.push({ userId: plan.userId, name: plan.name });
        });
        return notSent.sort((a, b) => a.userId.localeCompare(b.userId));
    }

    /**
     * What the caller hears when the transaction failed. An answer the service made itself (a 409) passes through. Anything else is
     * one fixed message: a database error can quote the values of the statement, and nothing about the new accounts may leave the server.
     */
    private saveFailure(error: unknown, pmId: string, workspaceId: string): HttpException {
        if (error instanceof HttpException) return error;
        const reason = isUniqueViolation(error) || isEmailTriggerError(error) ? 'conflict' : 'error';
        this.logger.warn(`security_event=users_import_failed reason=${reason} by=${pmId} workspace=${workspaceId}`);
        return reason === 'conflict'
            ? new ConflictException('An ID or an email was used by another account while saving. Nothing was saved. Check the file again.')
            : new InternalServerErrorException('The upload could not be saved. Nothing was saved.');
    }

    /** What the rows are compared with, read with a handful of queries however many rows there are. */
    private async loadContext(db: Db, workspaceId: string, rows: readonly { userId?: string | null; email?: string | null }[], userType: UserResource | null): Promise<ImportContext> {
        const ids = [...new Set(rows.map((row) => idOf(row.userId)).filter(Boolean))];
        const emails = [...new Set(rows.map((row) => emailOf(row.email)).filter(Boolean))];

        const users = new Map<string, ExistingUser>();
        const pmIds = new Set<string>();
        const emailOwners = new Map<string, string>();
        for (const part of chunks(ids)) {
            const found = await db.user.findMany({
                where: { userId: { in: part } },
                select: {
                    userId: true,
                    workspaceId: true,
                    archivedAt: true,
                    name: true,
                    email: true,
                    position: true,
                    customPosition: true,
                    attendanceMode: true,
                    resource: true,
                    onboardDate: true,
                    departureDate: true,
                    autoFilledFields: true,
                    ...CENTRAL_RND_SELECT,
                    memberships: { where: { leftAt: null }, select: { team: { select: { id: true, name: true } } } },
                },
            });
            for (const { memberships, ...user } of found) users.set(user.userId, { ...user, teams: memberships.map((membership) => membership.team) });
            for (const pm of await db.pm.findMany({ where: { pmId: { in: part } }, select: { pmId: true } })) pmIds.add(pm.pmId);
        }
        // Case does not matter for an email, so the lookup lower-cases the stored value too.
        for (const part of chunks(emails)) {
            const owners = await db.$queryRaw<{ email: string; id: string }[]>`
                SELECT lower("email") AS email, "userId" AS id FROM "User" WHERE lower("email") = ANY(${part})
                UNION ALL
                SELECT lower("email") AS email, "pmId" AS id FROM "Pm" WHERE lower("email") = ANY(${part})`;
            for (const owner of owners) emailOwners.set(owner.email, owner.id);
        }
        const teams = await db.team.findMany({ where: { workspaceId, archivedAt: null }, select: { id: true, name: true } });

        return { workspaceId, today: orgToday().toISOString().slice(0, 10), userType, users, pmIds, emailOwners, teams };
    }
}
