/**
 * Account provisioning rules shared by the Add PM integration and the
 * operator script that creates the very first PM (E01).
 *
 * Plain functions with no Nest dependency, so the command-line script can use
 * them without starting the API. NOTHING here is reachable over HTTP.
 */

import { randomBytes, randomInt } from 'node:crypto';

import type { PrismaService } from '../../prisma/prisma.service.js';
import { XP_RULE_DEFAULTS } from '../growth-core/xp/xp-rules.defaults.js';
import { nextPmId, slugify } from './account.js';
import { normalizeEmail } from './email.js';
import { hashPassword } from './password.js';

/** Initial PM bootstrap retains its PM-number allocation (PM001, PM002, ...). */
const PM_ID_FORMAT = /^PM\d{3,}$/;
export const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** IDs for PM and trainee accounts created through the dashboard. */
export const NEW_ACCOUNT_ID_FORMAT = /^BS[0-9]{4}$/;

// Mirrors the Prisma enums Position / AttendanceMode / UserResource.
export const POSITIONS = ['FRONTEND', 'BACKEND', 'FULLSTACK', 'QA', 'OTHER'] as const;
export const ATTENDANCE_MODES = ['PHYSICAL', 'ONLINE'] as const;
export const USER_RESOURCE_VALUES = [
    'TRAINEE',
    'CENTRAL_RND',
    'INDUSTRIAL_ATTACHMENT',
    'SBU',
] as const;

/** Strict "YYYY-MM-DD" calendar date -> that day at 00:00 UTC, else null. */
export function parseDateOnly(value: unknown): Date | null {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return null;
    }

    const date = new Date(`${value}T00:00:00.000Z`);

    return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
        ? null
        : date;
}
const PASSWORD_MIN_LENGTH = 8;
// scrypt hashes the whole input, so an absurdly long password is refused.
const PASSWORD_MAX_LENGTH = 128;

/** Why a password is not acceptable, or null. */
export function passwordProblem(password: unknown): string | null {
    if (typeof password !== 'string') {
        return 'Password is required.';
    }

    if (password.length < PASSWORD_MIN_LENGTH) {
        return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
    }

    if (password.length > PASSWORD_MAX_LENGTH) {
        return `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
    }

    return null;
}

// Letters and digits that cannot be mistaken for each other when the password is read aloud or copied by hand:
// no 0 O 1 l I (and no o, i).
const TEMP_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const TEMP_LOWER = 'abcdefghjkmnpqrstuvwxyz';
const TEMP_DIGITS = '23456789';
const TEMP_PASSWORD_LENGTH = 14;

/**
 * A random temporary password for a PM-reset account: crypto.randomInt only, at least one upper-case letter, lower-case letter and
 * digit, no ambiguous character. The PM never types it. It passes `passwordProblem`.
 */
export function generateTemporaryPassword(length: number = TEMP_PASSWORD_LENGTH): string {
    const size = Math.max(length, 12);
    const all = TEMP_UPPER + TEMP_LOWER + TEMP_DIGITS;
    const pick = (alphabet: string) => alphabet[randomInt(alphabet.length)]!;
    const chars = [pick(TEMP_UPPER), pick(TEMP_LOWER), pick(TEMP_DIGITS)];
    while (chars.length < size) chars.push(pick(all));
    // Fisher-Yates with randomInt, so the three guaranteed characters are not always first.
    for (let i = chars.length - 1; i > 0; i -= 1) {
        const j = randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j]!, chars[i]!];
    }
    return chars.join('');
}

export const isUniqueViolation = (error: unknown): boolean =>
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'P2002';

// The init migration's triggers (trg_pm_email / trg_user_email, ADR 0003 rule 5)
// raise a plain exception with this wording when an email already belongs to a
// PM or a user of the same workspace. Prisma does not give it a stable code, so
// the message is matched.
export const isEmailTriggerError = (error: unknown): boolean =>
    error instanceof Error && /is already used by a (User|PM)/.test(error.message);

type Db = Pick<PrismaService, 'pm' | 'user'>;

/**
 * True when the email belongs to any PM or user in ANY workspace
 * (case-insensitive). Agreed rule: an email, a PM ID and a User ID are each
 * unique in the whole system, not only inside one workspace. The database
 * enforces it too (see the migration "global_unique_email"); this check gives
 * the clean 409 answer before the database has to refuse.
 */
export async function emailInUse(db: Db, email: string): Promise<boolean> {
    const where = {
        email: { equals: normalizeEmail(email), mode: 'insensitive' as const },
    };

    const [pm, user] = await Promise.all([
        db.pm.findFirst({ where, select: { pmId: true } }),
        db.user.findFirst({ where, select: { userId: true } }),
    ]);

    return Boolean(pm || user);
}

export type InitialPmInput = {
    workspaceName: string;
    pmName: string;
    email: string;
    password: string;
    /** Defaults to the next free "PM###". */
    pmId?: string;
};

/**
 * Creates a new workspace with its first PM. Meant for an operator with
 * database access (see cli/provision-initial-pm.ts), never for an HTTP route.
 *
 * - Refuses to run when ANY PM already exists, so it cannot be used to create
 *   extra workspaces or accounts later.
 * - The PM must change the password at first sign-in (mustChangePassword = true).
 */
export async function provisionInitialPm(
    prisma: Pick<PrismaService, 'pm' | 'user' | 'workspace' | 'credential' | 'xpRule' | '$transaction'>,
    input: InitialPmInput,
): Promise<{ pmId: string; workspaceId: string }> {
    const workspaceName = input.workspaceName.trim();
    const pmName = input.pmName.trim();
    const email = normalizeEmail(input.email);

    if (!workspaceName || workspaceName.length > 120) {
        throw new Error('Workspace name is required (at most 120 characters).');
    }

    if (!pmName || pmName.length > 120) {
        throw new Error('PM name is required (at most 120 characters).');
    }

    if (!EMAIL_FORMAT.test(email) || email.length > 254) {
        throw new Error('A valid PM email is required.');
    }

    const weak = passwordProblem(input.password);

    if (weak) {
        throw new Error(weak);
    }

    if (input.pmId !== undefined && !PM_ID_FORMAT.test(input.pmId)) {
        throw new Error('PM ID must look like PM001.');
    }

    if (await prisma.pm.findFirst({ select: { pmId: true } })) {
        throw new Error(
            'A PM account already exists. This command only creates the very first PM.',
        );
    }

    if (await emailInUse(prisma, email)) {
        throw new Error('That email is already used by an account.');
    }

    const passwordHash = await hashPassword(input.password);

    return prisma.$transaction(async (tx) => {
        const workspace = await tx.workspace.create({
            data: {
                name: workspaceName,
                slug: `${slugify(workspaceName)}-${randomBytes(3).toString('hex')}`,
            },
        });

        const existing = await tx.pm.findMany({ select: { pmId: true } });
        const pmId = input.pmId ?? nextPmId(existing.map((row) => row.pmId));

        await tx.pm.create({
            data: {
                pmId,
                workspaceId: workspace.id,
                name: pmName,
                email,
                emailVerified: true,
                mustChangePassword: true,
            },
        });

        await tx.credential.create({
            data: { workspaceId: workspace.id, pmId, passwordHash },
        });

        // The workspace's default XP rules, so the rules screen and kudos limits work at once.
        await tx.xpRule.create({
            data: { workspaceId: workspace.id, ...XP_RULE_DEFAULTS, updatedById: pmId },
        });

        return { pmId, workspaceId: workspace.id };
    });
}
