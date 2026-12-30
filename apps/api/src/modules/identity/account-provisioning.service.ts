import { ASSESSMENT_MINUTES_MESSAGE, isAssessmentMinutes, type CentralRndDetailsInput } from '@bs23/contracts';
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type {
    AttendanceMode,
    Position,
    UserResource,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { sendAccountCreatedMail } from './account-created-mail.js';
import { orgToday, userSignInBlock, type AuthRole } from './account.js';
import { recordAccountNotice, SECURITY_CATEGORY } from './account-notices.js';
import { centralRndColumns, readCentralRndDetails } from './central-rnd-details.js';
import { isEmailFormat, normalizeEmail } from './email.js';
import { webAppUrl } from './identity-env.js';
import { logMailAttempt } from './mail-log.js';
import { MailService } from './mail.service.js';
import { hashPassword } from './password.js';
import {
    ATTENDANCE_MODES,
    NEW_ACCOUNT_ID_FORMAT,
    POSITIONS,
    USER_RESOURCE_VALUES,
    emailInUse,
    isEmailTriggerError,
    generateTemporaryPassword,
    isUniqueViolation,
    parseDateOnly,
    passwordProblem,
} from './provisioning.js';

/** Names used in the account email. */
const POSITION_LABEL: Record<Position, string> = {
    FRONTEND: 'Frontend Developer',
    BACKEND: 'Backend Developer',
    FULLSTACK: 'Full-Stack Developer',
    QA: 'Quality Assurance',
    OTHER: 'Other',
};

const RESOURCE_LABEL: Record<UserResource, string> = {
    TRAINEE: 'Trainee',
    CENTRAL_RND: 'Central RND',
    INDUSTRIAL_ATTACHMENT: 'Industrial Attachment',
    SBU: 'SBU',
};

/** Advisory-lock key that serializes PM resets of one trainee (also used by the e2e test). */
export const resetLockKey = (userId: string) => `pm-password-reset:${userId}`;

/** `request.user` as JwtAuthGuard sets it. Re-checked against the database. */
export type ProvisioningActor = {
    sub: string;
    role: AuthRole;
    workspaceId: string;
};

/** Add PM (PRD FR-DIR-09): name, email, PM ID, password. All required. */
export type CreatePmInput = {
    pmId: string;
    name: string;
    email: string;
    password: string;
};

/**
 * Add Trainee (PRD FR-DIR-04). Every field is required except `resource`,
 * which defaults to TRAINEE (the PRD names it the default type), the Central R&D details (all optional) and, for a
 * CENTRAL_RND user only, the departure date.
 */
export type CreateTraineeInput = CentralRndDetailsInput & {
    userId: string;
    name: string;
    email: string;
    temporaryPassword: string;
    position: string;
    customPosition?: string;
    attendanceMode: string;
    /** YYYY-MM-DD */
    onboardDate: string;
    /** YYYY-MM-DD, after the onboarding date and in the future. Only a CENTRAL_RND user may leave it out (null or empty). */
    departureDate?: string | null;
    resource?: string;
    /** Zero or more teams owned by the acting PM. */
    teamIds?: string[];
    /** Whole minutes, 1 or more */
    skillAssessmentMinutes?: number;
    /** 1-1000 */
    skillAssessmentMarks?: number;
};

export type CreatedPm = {
    pmId: string;
    workspaceId: string;
    name: string;
    email: string;
    mustChangePassword: true;
    /** True only when a mail provider really delivered the credentials email (it carries the temporary password). */
    emailSent: boolean;
};

export type CreatedTrainee = {
    userId: string;
    workspaceId: string;
    pmId: string;
    name: string;
    email: string;
    resource: string;
    position: string;
    attendanceMode: string;
    onboardDate: string;
    /** null only for a CENTRAL_RND user created without one. */
    departureDate: string | null;
    skillAssessmentMinutes: number | null;
    skillAssessmentMarks: number | null;
    teamIds: string[];
    /** The account is active immediately; nothing depends on the email. */
    active: true;
    mustChangePassword: true;
    /** True only when a mail provider really delivered the credentials email (it carries the temporary password). */
    emailSent: boolean;
};

/**
 * Account provisioning for the PM Dashboard's "Add PM" and "Add Trainee"
 * workflows. The product team decided that E01 owns the backend of both.
 *
 * Authorization is checked here against the database, not trusted from the
 * caller: only a PM of the same workspace may create accounts. The
 * workspace, the creating PM (`pmId`) and the role of a new account come from
 * the verified actor, never from the request body. The controller adds the JWT
 * + role guards on top; this check is the second, independent line of defence.
 *
 * There is NO invitation flow here. The approved schema cannot keep an
 * invitation token apart from a password-reset token (AuthTokenType has only
 * EMAIL_VERIFICATION and PASSWORD_RESET), so that part is stopped until the
 * schema owner decides (see identity/README.md, "Schema gap").
 */
@Injectable()
export class AccountProvisioningService {
    private readonly logger = new Logger('Security');

    constructor(
        private readonly prisma: PrismaService,
        private readonly config: ConfigService,
        private readonly mail: MailService,
    ) { }

    // The actor must be a PM that still exists in the workspace the caller
    // claims. A trainee, a stale token or another workspace fails here.
    private async requireActorPm(actor: ProvisioningActor, denied = 'Only a PM of this workspace can create accounts.') {
        const pm =
            actor?.role === 'PM' && typeof actor.sub === 'string'
                ? await this.prisma.pm.findUnique({
                    where: { pmId: actor.sub },
                    select: { pmId: true, workspaceId: true },
                })
                : null;

        if (!pm || pm.workspaceId !== actor.workspaceId) {
            this.logger.warn(
                `security_event=provisioning_denied actor=${String(actor?.sub)} role=${String(actor?.role)}`,
            );
            throw new ForbiddenException(denied);
        }

        return pm;
    }

    private requiredText(value: unknown, label: string, max = 120): string {
        const text = typeof value === 'string' ? value.trim() : '';

        if (!text || text.length > max) {
            throw new BadRequestException(
                `${label} is required (at most ${max} characters).`,
            );
        }

        return text;
    }

    private requiredEmail(value: unknown): string {
        const email = normalizeEmail(typeof value === 'string' ? value : '');

        if (!isEmailFormat(email) || email.length > 254) {
            throw new BadRequestException('A valid email is required.');
        }

        return email;
    }

    private requiredMinutes(value: unknown): number {
        if (!isAssessmentMinutes(value)) {
            throw new BadRequestException(`Skill assessment time: ${ASSESSMENT_MINUTES_MESSAGE}`);
        }

        return value;
    }

    private requiredInt(value: unknown, label: string, min: number, max: number): number {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
            throw new BadRequestException(`${label} is required and must be ${min}-${max}.`);
        }

        return value;
    }

    private async mapCreateError(error: unknown, email: string, idMessage: string): Promise<never> {
        if (isEmailTriggerError(error)) {
            throw new ConflictException('Email is already in use.');
        }

        if (isUniqueViolation(error)) {
            throw new ConflictException(
                (await emailInUse(this.prisma, email)) ? 'Email is already in use.' : idMessage,
            );
        }

        throw error;
    }

    /**
     * Add PM (PRD FR-DIR-09, E01 SRS FR-16: there is no public PM sign-up).
     * Creates a PM in the actor's workspace with the password the acting PM
     * typed. There is no email verification (an E01 v1 decision): the new PM
     * can sign in at once and must change the password at first sign-in. The
     * PM, credential and notification are ONE transaction. The
     * credentials are mailed afterwards, best effort (`emailSent`).
     */
    async createPm(actor: ProvisioningActor, input: CreatePmInput): Promise<CreatedPm> {
        const actorPm = await this.requireActorPm(actor);

        const pmId = typeof input.pmId === 'string' ? input.pmId.trim() : '';
        const name = this.requiredText(input.name, 'Name');
        const email = this.requiredEmail(input.email);

        if (!NEW_ACCOUNT_ID_FORMAT.test(pmId)) {
            throw new BadRequestException('PM ID must be BS followed by four digits.');
        }

        const weak = passwordProblem(input.password);

        if (weak) {
            throw new BadRequestException(weak);
        }

        if (await emailInUse(this.prisma, email)) {
            throw new ConflictException('Email is already in use.');
        }

        if (await this.prisma.pm.findUnique({ where: { pmId }, select: { pmId: true } })) {
            throw new ConflictException('PM ID already exists.');
        }

        const passwordHash = await hashPassword(input.password);
        const workspaceId = actorPm.workspaceId;

        try {
            await this.prisma.$transaction(async (tx) => {
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'account-id:' + pmId}))`;
                if (await tx.user.findUnique({ where: { userId: pmId }, select: { userId: true } })) {
                    throw new ConflictException('PM ID already exists.');
                }
                await tx.pm.create({
                    data: {
                        pmId,
                        workspaceId,
                        name,
                        email,
                        // No verification step: the column is true for every new account.
                        emailVerified: true,
                        mustChangePassword: true,
                    },
                });

                await tx.credential.create({
                    data: { workspaceId, pmId, passwordHash },
                });

                await recordAccountNotice(tx, {
                    workspaceId,
                    account: { role: 'PM', id: pmId },
                    notification: {
                        category: SECURITY_CATEGORY,
                        title: 'Your PM account was created',
                        message: `Your PM account was created by ${actorPm.pmId}. Sign in with your email and temporary password, then choose a new password.`,
                    },
                });
            });
        } catch (error) {
            return this.mapCreateError(error, email, 'PM ID already exists.');
        }

        this.logger.log(
            `security_event=pm_provisioned pm=${pmId} by=${actorPm.pmId} workspace=${workspaceId}`,
        );

        const { emailSent } = await sendAccountCreatedMail(this.mail, webAppUrl(this.config), {
            name,
            email,
            accountId: pmId,
            createdByPmId: actorPm.pmId,
            temporaryPassword: input.password,
            signInWithEmail: true,
        });

        return {
            pmId,
            workspaceId,
            name,
            email,
            mustChangePassword: true,
            emailSent,
        };
    }

    /**
     * Add Trainee (PRD FR-DIR-04, journey J1). The account is ACTIVE as soon
     * as this returns: the acting PM's temporary password is stored and
     * `mustChangePassword = true`, so the first login is sent to the password
     * change. After the transaction the credentials (ID, temporary password,
     * sign-in link) are mailed best effort; nothing depends on delivery and
     * `emailSent` says whether it went out.
     *
     * Scope: `User.pmId` records the ACTING PM as the creator of the trainee,
     * and every team must be an active team of the same workspace. A team of
     * another workspace or an unknown team gives the same "not found" answer. The user, memberships, credential
     * and notification are ONE transaction: a failure leaves
     * nothing behind.
     */
    async createTrainee(actor: ProvisioningActor, input: CreateTraineeInput): Promise<CreatedTrainee> {
        const actorPm = await this.requireActorPm(actor);
        const workspaceId = actorPm.workspaceId;

        const userId = (typeof input.userId === 'string' ? input.userId.trim() : '').toUpperCase();
        const name = this.requiredText(input.name, 'Name');
        const email = this.requiredEmail(input.email);

        if (!NEW_ACCOUNT_ID_FORMAT.test(userId)) {
            throw new BadRequestException('User ID must be BS followed by four digits.');
        }

        const weak = passwordProblem(input.temporaryPassword);

        if (weak) {
            throw new BadRequestException(weak);
        }

        if (!POSITIONS.includes(input.position as (typeof POSITIONS)[number])) {
            throw new BadRequestException('Choose a valid position.');
        }
        const customPosition = input.position === 'OTHER' ? input.customPosition?.trim() : undefined;
        if (input.position === 'OTHER' && (!customPosition || customPosition.length > 100)) {
            throw new BadRequestException('Enter a position name of up to 100 characters.');
        }

        if (!ATTENDANCE_MODES.includes(input.attendanceMode as (typeof ATTENDANCE_MODES)[number])) {
            throw new BadRequestException('Attendance mode must be PHYSICAL or ONLINE.');
        }

        const resource = input.resource ?? 'TRAINEE';

        if (!USER_RESOURCE_VALUES.includes(resource as (typeof USER_RESOURCE_VALUES)[number])) {
            throw new BadRequestException('Resource is not valid.');
        }

        const onboardDate = parseDateOnly(input.onboardDate);

        if (!onboardDate) {
            throw new BadRequestException('Onboarding date must be a valid YYYY-MM-DD date.');
        }

        // A Central R&D user may have no departure date (the nightly job never archives such a user). Every other resource needs one.
        const noDeparture = input.departureDate === undefined || input.departureDate === null || input.departureDate === '';
        let departureDate: Date | null = null;

        if (!(noDeparture && resource === 'CENTRAL_RND')) {
            departureDate = parseDateOnly(input.departureDate);

            if (!departureDate) {
                throw new BadRequestException('Departure date is required (YYYY-MM-DD).');
            }

            if (departureDate.getTime() <= onboardDate.getTime()) {
                throw new BadRequestException('Departure date must be after the onboarding date.');
            }

            // An account whose departure date has already passed could never sign in.
            if (departureDate.getTime() <= orgToday().getTime()) {
                throw new BadRequestException('Departure date must be in the future.');
            }
        }

        const details = readCentralRndDetails(input);

        const minutes = input.skillAssessmentMinutes === undefined ? null : this.requiredMinutes(input.skillAssessmentMinutes);
        const marks = input.skillAssessmentMarks === undefined ? null : this.requiredInt(input.skillAssessmentMarks, 'Skill assessment marks', 1, 1000);

        const teamIds = Array.isArray(input.teamIds)
            ? [...new Set(input.teamIds.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))]
            : [];

        if (teamIds.length > 50) {
            throw new BadRequestException('Choose at most 50 teams.');
        }

        // Any active team of the acting PM's workspace (every PM manages every team in the workspace).
        const teams = teamIds.length
            ? await this.prisma.team.findMany({
                where: { id: { in: teamIds }, workspaceId, archivedAt: null },
                select: { id: true, name: true },
            })
            : [];

        if (teams.length !== teamIds.length) {
            throw new BadRequestException('One or more teams were not found.');
        }

        if (await emailInUse(this.prisma, email)) {
            throw new ConflictException('Email is already in use.');
        }

        if (await this.prisma.user.findUnique({ where: { userId }, select: { userId: true } })) {
            throw new ConflictException('Trainee ID already exists.');
        }

        const passwordHash = await hashPassword(input.temporaryPassword);

        try {
            await this.prisma.$transaction(async (tx) => {
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'account-id:' + userId}))`;
                if (await tx.pm.findUnique({ where: { pmId: userId }, select: { pmId: true } })) {
                    throw new ConflictException('Trainee ID already exists.');
                }
                await tx.user.create({
                    data: {
                        userId,
                        workspaceId,
                        name,
                        email,
                        resource: resource as UserResource,
                        pmId: actorPm.pmId,
                        position: input.position as Position,
                        ...(customPosition ? { customPosition } : {}),
                        attendanceMode: input.attendanceMode as AttendanceMode,
                        onboardDate,
                        departureDate,
                        skillAssessmentMinutes: minutes,
                        skillAssessmentMarks: marks,
                        ...centralRndColumns(details),
                        mustChangePassword: true,
                        emailVerified: true,
                    },
                });

                for (const teamId of teamIds) {
                    await tx.membership.create({
                        data: { workspaceId, teamId, userId },
                    });
                }

                await tx.credential.create({
                    data: { workspaceId, userId, passwordHash },
                });

                await recordAccountNotice(tx, {
                    workspaceId,
                    account: { role: 'USER', id: userId },
                    notification: {
                        category: SECURITY_CATEGORY,
                        title: 'Your account was created',
                        message: `Your account was created by ${actorPm.pmId}. Sign in with your user ID and temporary password, then choose a new password.`,
                        link: '/change-password',
                    },
                });
            });
        } catch (error) {
            return this.mapCreateError(error, email, 'Trainee ID already exists.');
        }

        this.logger.log(
            `security_event=trainee_provisioned user=${userId} by=${actorPm.pmId} workspace=${workspaceId}`,
        );

        const { emailSent } = await sendAccountCreatedMail(this.mail, webAppUrl(this.config), {
            name,
            email,
            accountId: userId,
            createdByPmId: actorPm.pmId,
            temporaryPassword: input.temporaryPassword,
            details: [
                ['Team', teams.length ? teams.map((team) => team.name).sort().join(', ') : 'Not assigned yet'],
                ['Position', customPosition ?? POSITION_LABEL[input.position as Position]],
                ['Resource', RESOURCE_LABEL[resource as UserResource]],
                ['Attendance mode', input.attendanceMode === 'ONLINE' ? 'Online' : 'Physical'],
                ['Onboarding date', input.onboardDate],
                ['Departure date', departureDate ? (input.departureDate as string) : 'Not set'],
            ],
        });

        return {
            userId,
            workspaceId,
            pmId: actorPm.pmId,
            name,
            email,
            resource,
            position: input.position,
            attendanceMode: input.attendanceMode,
            onboardDate: input.onboardDate,
            departureDate: departureDate ? (input.departureDate as string) : null,
            skillAssessmentMinutes: minutes,
            skillAssessmentMarks: marks,
            teamIds,
            active: true,
            mustChangePassword: true,
            emailSent,
        };
    }

    /**
     * A PM sets a temporary password for a trainee of the same workspace (for a trainee who is locked out, for example when mail is
     * disabled). Any PM of the workspace may do it. The server generates the password and returns it ONCE in this result: it is never
     * logged and never written to an event, a notification, a mail or an error. One transaction: the credential, `mustChangePassword`,
     * the ended sessions, the spent reset links, the event and the notice for the trainee.
     *
     * The target must be a User of the PM's workspace. A PM id, an unknown id and a user of another workspace all give the same 404.
     */
    async resetTraineePassword(actor: ProvisioningActor, userId: string): Promise<{ temporaryPassword: string }> {
        const actorPm = await this.requireActorPm(actor, 'Only a PM of this workspace can reset a password.');
        const workspaceId = actorPm.workspaceId;
        const id = typeof userId === 'string' ? userId.trim() : '';

        const user =
            id && id.length <= 64
                ? await this.prisma.user.findFirst({
                    where: { userId: id, workspaceId },
                    select: { userId: true, name: true, email: true, archivedAt: true, departureDate: true },
                })
                : null;

        if (!user) {
            throw new NotFoundException('Trainee not found.');
        }

        if (userSignInBlock(user)) {
            throw new ConflictException('This account is inactive. Activate it before you reset its password.');
        }

        const temporaryPassword = generateTemporaryPassword();
        const passwordHash = await hashPassword(temporaryPassword);
        const now = new Date();

        const outcome = await this.prisma.$transaction(async (tx) => {
            // One reset per trainee at a time. A second PM (or a double click)
            // that arrives while one is running is told so instead of silently
            // replacing the password the first PM was just shown.
            const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${resetLockKey(user.userId)})) AS locked`;

            if (!locked) {
                return 'busy' as const;
            }

            await tx.credential.upsert({
                where: { userId: user.userId },
                create: { workspaceId, userId: user.userId, passwordHash, passwordChangedAt: now },
                update: { passwordHash, passwordChangedAt: now },
            });
            await tx.user.update({ where: { userId: user.userId }, data: { mustChangePassword: true } });
            await tx.session.updateMany({ where: { userId: user.userId, endedAt: null }, data: { endedAt: now } });
            await tx.authToken.updateMany({
                where: { userId: user.userId, type: 'PASSWORD_RESET', usedAt: null },
                data: { usedAt: now },
            });
            await recordAccountNotice(tx, {
                workspaceId,
                account: { role: 'USER', id: user.userId },
                notification: {
                    category: SECURITY_CATEGORY,
                    title: 'Your PM reset your password',
                    message: 'Your PM reset your password. Sign in with the temporary password and choose a new one.',
                    link: '/change-password',
                },
            });

            return 'done' as const;
        });

        if (outcome === 'busy') {
            throw new ConflictException('A reset for this trainee is already in progress.');
        }

        this.logger.log(`security_event=password_reset_by_pm user=${user.userId} by=${actorPm.pmId} workspace=${workspaceId}`);

        // A notice for the trainee, so a reset they did not expect does not go unseen. It never holds the
        // password or a link. Sent after the answer, with its own catch; nothing when mail is disabled.
        if (this.mail.isEnabled()) {
            void this.sendResetNotice(user, now);
        }

        return { temporaryPassword };
    }

    private async sendResetNotice(user: { userId: string; name: string; email: string }, when: Date) {
        try {
            const result = await this.mail.send({
                to: user.email,
                subject: 'Your BS23 Training Workspace password was reset',
                text:
                    `Hello ${user.name},\n\n` +
                    `Your PM reset your password on ${when.toISOString().slice(0, 10)}. ` +
                    'If you did not expect this, contact your PM.',
            });

            logMailAttempt(this.logger, user.userId, result, 'pm_reset_notice');
        } catch {
            logMailAttempt(this.logger, user.userId, 'exception', 'pm_reset_notice');
        }
    }
}
