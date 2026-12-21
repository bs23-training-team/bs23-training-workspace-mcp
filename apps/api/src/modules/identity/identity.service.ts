import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import {
    BadRequestException,
    ConflictException,
    Injectable,
    Logger,
    NotFoundException,
    UnauthorizedException,
} from '@nestjs/common';

import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { PrismaService } from '../../prisma/prisma.service.js';
import { logMailAttempt } from './mail-log.js';
import { MailService } from './mail.service.js';
import { classifyIdentifier } from './identifier.js';
import { LoginDto } from './dto/login.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { normalizeEmail } from './email.js';
import { exposeDevTokens, webAppUrl } from './identity-env.js';
import { recordAuthEvent, SECURITY_CATEGORY } from './auth-events.js';
import {
    DUMMY_PASSWORD_HASH,
    hashPassword,
    verifyPassword,
} from './password.js';
import {
    PM_FIELDS,
    USER_FIELDS,
    accountFromPm,
    accountFromUser,
    ownerData,
    resolveSessionOwner,
    signInBlockMessage,
    toSessionUser,
    userSignInBlock,
    type Account,
    type AuthRole,
    type SignInBlock,
} from './account.js';

const ACCESS_TOKEN_TTL = '15m';
const DAY_MS = 24 * 60 * 60 * 1000;
// FR-AUTH-01: "remember me" gives a longer session. The PRD gives no number:
// 7 days is the previous fixed lifetime, 30 days is the remembered one
// (to be confirmed with the PRD owner, see identity/README.md).
const SESSION_TTL_DAYS = 7;
const REMEMBERED_SESSION_TTL_DAYS = 30;
// The shared schema documents a 30-minute reset link (AuthTokenType comment).
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
const sha256 = (value: string) =>
    createHash('sha256').update(value).digest('hex');

// A refresh token whose answer never reached the browser is accepted once more for this long after the rotation
// (identity/README.md, "Refresh grace"). A stolen old token works for up to this long without being detected.
export const REFRESH_GRACE_MS = 30_000;
// How often one refresh re-reads and retries its swap when other requests keep changing the session.
const REFRESH_ATTEMPTS = 3;

const REFRESH_ROW_FIELDS = {
    tokenHash: true,
    previousRefreshHash: true,
    refreshRotatedAt: true,
    endedAt: true,
    expiresAt: true,
    createdAt: true,
} as const;

type RefreshRow = {
    tokenHash: string;
    previousRefreshHash: string | null;
    refreshRotatedAt: Date | null;
    endedAt: Date | null;
    expiresAt: Date;
    createdAt: Date;
};

type RefreshClass =
    | { type: 'current' }
    | { type: 'grace'; ageMs: number }
    | { type: 'replay'; reason: 'hash_mismatch' | 'grace_expired' };

/** Which token is this: the current one, the previous one inside the grace window, or a replay. */
function classifyRefreshToken(row: RefreshRow, presentedHash: string, now: number): RefreshClass {
    if (presentedHash === row.tokenHash) {
        return { type: 'current' };
    }

    if (row.previousRefreshHash && presentedHash === row.previousRefreshHash) {
        const ageMs = row.refreshRotatedAt ? now - row.refreshRotatedAt.getTime() : Infinity;

        return ageMs >= 0 && ageMs <= REFRESH_GRACE_MS
            ? { type: 'grace', ageMs }
            : { type: 'replay', reason: 'grace_expired' };
    }

    return { type: 'replay', reason: 'hash_mismatch' };
}

type LoginCandidate = {
    account: Account;
    passwordHash: string;
    block: SignInBlock;
};

@Injectable()
export class IdentityService {
    private readonly logger = new Logger(IdentityService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly jwtService: JwtService,
        private readonly configService: ConfigService,
        private readonly mailService: MailService,
    ) { }

    // ---------------------------------------------------------------
    // Passwords (see password.ts). Exposed on the service so E02 can hash the
    // temporary password it sets when it creates a user or a PM.
    // ---------------------------------------------------------------

    hashPassword(password: string): Promise<string> {
        return hashPassword(password);
    }

    verifyPassword(password: string, storedHash: string): Promise<boolean> {
        return verifyPassword(password, storedHash);
    }

    // ---------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------

    // Raw reset tokens are only returned in API responses when
    // IDENTITY_EXPOSE_DEV_TOKENS=true outside production (see identity-env.ts).
    private exposeDevTokens(): boolean {
        return exposeDevTokens(this.configService);
    }

    private webAppUrl(): string | null {
        return webAppUrl(this.configService);
    }

    // One structured line per security-relevant event. Fields are IDs and
    // reason codes only: never a password, token, hash or email (SEC-09).
    private audit(
        event: string,
        fields: Record<string, string | number | boolean | undefined> = {},
        level: 'log' | 'warn' = 'log',
    ) {
        const details = Object.entries(fields)
            .filter(([, value]) => value !== undefined)
            .map(([key, value]) => `${key}=${value}`)
            .join(' ');

        this.logger[level](`security_event=${event}${details ? ` ${details}` : ''}`);
    }

    // ---------------------------------------------------------------
    // Sessions & tokens
    // ---------------------------------------------------------------

    private async signTokens(
        account: Account,
        sessionId: string,
        sessionExpiresAt: Date,
    ) {
        const payload = {
            sub: account.id,
            sid: sessionId,
            workspaceId: account.workspaceId,
            role: account.role,
        };

        const accessToken = await this.jwtService.signAsync(payload, {
            secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
            algorithm: 'HS256',
            expiresIn: ACCESS_TOKEN_TTL,
        });

        // The refresh token lives as long as the session. jti makes every
        // refresh token unique, even when two are issued in the same second,
        // so rotation always produces a different hash.
        const remainingSeconds = Math.max(
            1,
            Math.floor((sessionExpiresAt.getTime() - Date.now()) / 1000),
        );

        const refreshToken = await this.jwtService.signAsync(
            { ...payload, jti: randomUUID() },
            {
                secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
                algorithm: 'HS256',
                expiresIn: remainingSeconds,
            },
        );

        return { accessToken, refreshToken };
    }

    // Finds the account a login identifier may sign in to (agreed E01 rule,
    // E01 SRS 2.1 / 5.1 / 6; ADR 0003).
    //  - email      -> `Pm` only (a user can never sign in with an email)
    //  - Trainee ID -> `User.userId` only (a PM can never sign in with an ID)
    // Returns null for every combination that is not allowed.
    private async findLoginCandidate(
        identifier: string,
    ): Promise<LoginCandidate | null> {
        const parsed = classifyIdentifier(identifier);

        if (parsed.kind === 'EMAIL') {
            // `Pm.email` is unique only per workspace, so the same email can
            // exist in two workspaces. Which one to sign in to is an open
            // E10/E11 decision; until then an ambiguous email fails closed.
            const matches = await this.prisma.pm.findMany({
                where: { email: { equals: parsed.value, mode: 'insensitive' } },
                include: { credential: true },
                take: 2,
            });

            if (matches.length > 1) {
                // Ids only (never the email) so an operator can find and fix the rows.
                this.logger.warn(
                    `Sign-in refused: one email matches more than one PM account (old data from before the global email rule). Needs an E10/E11 decision. accounts=${matches.map((pm) => pm.pmId).join(',')}`,
                );
                return null;
            }

            const pm = matches[0];

            if (!pm?.credential) {
                return null;
            }

            return {
                account: accountFromPm(pm),
                passwordHash: pm.credential.passwordHash,
                block: null,
            };
        }

        const user = await this.prisma.user.findUnique({
            where: { userId: parsed.value },
            include: { credential: true },
        });

        if (!user?.credential) {
            return null;
        }

        return {
            account: accountFromUser(user),
            passwordHash: user.credential.passwordHash,
            block: userSignInBlock(user),
        };
    }

    // `verifiedPasswordHash` is the hash the password was checked against. The
    // session is only created while the credential still holds that hash, in
    // the same transaction, so a reset or a change that finished in between
    // cannot be followed by a session that signed in with the old password.
    private async startSession(
        account: Account,
        remembered: boolean,
        verifiedPasswordHash: string,
        device?: string,
    ) {
        const sessionId = randomUUID();
        const ttlDays = remembered
            ? REMEMBERED_SESSION_TTL_DAYS
            : SESSION_TTL_DAYS;
        const expiresAt = new Date(Date.now() + ttlDays * DAY_MS);
        const tokens = await this.signTokens(account, sessionId, expiresAt);

        await this.prisma.$transaction(async (tx) => {
            // A conditional update takes the row lock: a reset that commits first
            // makes this match nothing, one that starts later waits for us and
            // then ends the session we are about to create.
            const unchanged = await tx.credential.updateMany({
                where: {
                    ...ownerData(account.role, account.id),
                    passwordHash: verifiedPasswordHash,
                },
                data: { updatedAt: new Date() },
            });

            if (unchanged.count === 0) {
                this.audit(
                    'login_failed',
                    { reason: 'password_changed_during_login', account: account.id },
                    'warn',
                );
                throw new UnauthorizedException('Invalid credentials.');
            }

            await tx.session.create({
                data: {
                    id: sessionId,
                    workspaceId: account.workspaceId,
                    ...ownerData(account.role, account.id),
                    tokenHash: sha256(tokens.refreshToken),
                    device: (device?.trim() || 'unknown').slice(0, 255),
                    remembered,
                    expiresAt,
                    lastSeenAt: new Date(),
                },
            });
        });

        return { tokens, expiresAt };
    }

    // Login (PM and user share this endpoint)
    async login(dto: LoginDto, device?: string, ip?: string) {
        const candidate = await this.findLoginCandidate(dto.identifier);

        // Always run the password check (against a dummy hash when there is no
        // account) so an unknown account and a wrong password look the same.
        const passwordOk = await this.verifyPassword(
            dto.password,
            candidate?.passwordHash ?? DUMMY_PASSWORD_HASH,
        );

        if (!candidate || !passwordOk) {
            this.audit(
                'login_failed',
                { reason: candidate ? 'bad_password' : 'unknown_account', ip },
                'warn',
            );
            throw new UnauthorizedException('Invalid credentials.');
        }

        // Checked after the password so account state is only revealed to
        // someone who knows the password.
        if (candidate.block) {
            this.audit(
                'login_blocked',
                { account: candidate.account.id, reason: candidate.block, ip },
                'warn',
            );
        }

        if (candidate.block) {
            throw new UnauthorizedException(signInBlockMessage(candidate.block));
        }

        const remembered = dto.rememberMe === true;
        const { tokens, expiresAt } = await this.startSession(
            candidate.account,
            remembered,
            candidate.passwordHash,
            device,
        );

        this.audit('login_succeeded', {
            account: candidate.account.id,
            role: candidate.account.role,
            remembered,
            ip,
        });

        return {
            message: 'Login successful.',
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            user: toSessionUser(candidate.account),
            session: { expiresAt, remembered },
        };
    }

    // Rotate the refresh token.
    //
    // A session keeps the hash of its CURRENT refresh token and of the PREVIOUS one with the time of the last rotation.
    //  - current token            -> rotate: current becomes previous, a new current is stored.
    //  - previous token, inside   -> the browser never got the answer of the last rotation (timeout, proxy, reload).
    //    the grace window            Only hashes are stored, so the same new token cannot be sent again: rotate the
    //                                current token to a NEW pair instead, and end nothing.
    //  - anything else            -> an old token used again (or the previous one after the window): treated as theft,
    //                                every session of that account is ended.
    // Every write is a compare-and-swap on the hashes that were read, so two requests with the same token cannot both
    // win; the loser reads the session again and is classified against what the winner stored (see REFRESH_ATTEMPTS).
    async refresh(refreshToken: string) {
        let payload: { sub?: string; sid?: string };

        try {
            payload = await this.jwtService.verifyAsync(refreshToken, {
                secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
                algorithms: ['HS256'],
            });
        } catch {
            throw new UnauthorizedException('Invalid or expired refresh token.');
        }

        if (!payload.sub || !payload.sid) {
            throw new UnauthorizedException('Invalid or expired refresh token.');
        }

        const session = await this.prisma.session.findUnique({
            where: { id: payload.sid },
            include: {
                pm: { select: PM_FIELDS },
                user: { select: USER_FIELDS },
            },
        });

        const owner = session ? resolveSessionOwner(session) : null;

        if (
            !session ||
            !owner ||
            session.endedAt ||
            session.expiresAt <= new Date() ||
            owner.account.id !== payload.sub
        ) {
            throw new UnauthorizedException('Invalid or expired refresh token.');
        }

        if (owner.block) {
            // The account was archived: end the session. The grace never revives it.
            await this.endSession(session.id);
            throw new UnauthorizedException('Invalid or expired refresh token.');
        }

        const presentedHash = sha256(refreshToken);

        // Classified ONCE, on the session as first read. A token that was the current or the previous one at that
        // moment is genuine; if other requests with the same token win the swaps first, this one is not turned into a
        // "replay" by what they stored (it would be, after two rotations), it just rotates again from the fresh state.
        const first = classifyRefreshToken(session, presentedHash, Date.now());

        if (first.type === 'replay') {
            await this.endAllSessions(owner.account, session.workspaceId);
            this.audit(
                'refresh_reuse_detected',
                {
                    reason: first.reason,
                    account: owner.account.id,
                    session: session.id,
                    session_age_seconds: Math.max(0, Math.floor((Date.now() - session.createdAt.getTime()) / 1000)),
                },
                'warn',
            );
            throw new UnauthorizedException('Invalid or expired refresh token.');
        }

        let row: RefreshRow = session;
        let graceAgeMs: number | null = first.type === 'grace' ? first.ageMs : null;

        for (let attempt = 0; attempt < REFRESH_ATTEMPTS; attempt += 1) {
            if (attempt > 0) {
                // The swap missed: another request changed the session first. Look again before going on.
                const fresh = await this.prisma.session.findUnique({
                    where: { id: session.id },
                    select: REFRESH_ROW_FIELDS,
                });

                if (!fresh || fresh.endedAt || fresh.expiresAt <= new Date()) {
                    // Lost a race with a logout, a password change or a reset: this session is over, but nothing was
                    // stolen. End nothing else.
                    this.audit(
                        'refresh_rejected',
                        { reason: 'session_ended', account: owner.account.id, session: session.id },
                        'warn',
                    );
                    throw new UnauthorizedException('Invalid or expired refresh token.');
                }

                row = fresh;
                // Someone else rotated first, so this answer is a grace one: it replaces a token the browser may have lost.
                graceAgeMs = fresh.refreshRotatedAt ? Math.max(0, Date.now() - fresh.refreshRotatedAt.getTime()) : 0;
            }

            const tokens = await this.signTokens(owner.account, session.id, session.expiresAt);
            const now = Date.now();

            // Rotation: the hash being replaced becomes the previous one. The swap only matches while the session
            // still holds exactly the hashes that were read (and has not ended).
            const rotated = await this.prisma.session.updateMany({
                where: {
                    id: session.id,
                    endedAt: null,
                    tokenHash: row.tokenHash,
                    previousRefreshHash: row.previousRefreshHash,
                },
                data: {
                    tokenHash: sha256(tokens.refreshToken),
                    previousRefreshHash: row.tokenHash,
                    refreshRotatedAt: new Date(now),
                    lastSeenAt: new Date(now),
                },
            });

            if (rotated.count === 1) {
                if (graceAgeMs !== null) {
                    this.audit('refresh_grace_used', {
                        account: owner.account.id,
                        session: session.id,
                        age_ms: graceAgeMs,
                    });
                }

                return {
                    message: 'Token refreshed.',
                    accessToken: tokens.accessToken,
                    refreshToken: tokens.refreshToken,
                    user: toSessionUser(owner.account),
                    session: {
                        expiresAt: session.expiresAt,
                        remembered: session.remembered,
                    },
                };
            }
        }

        // Several requests kept winning against this one. Nothing is known to be wrong: a plain refusal, nothing ended.
        this.audit(
            'refresh_rejected',
            { reason: 'contention', account: owner.account.id, session: session.id },
            'warn',
        );
        throw new UnauthorizedException('Invalid or expired refresh token.');
    }

    private async endAllSessions(account: Account, workspaceId: string) {
        await this.prisma.session.updateMany({
            where: {
                ...ownerData(account.role, account.id),
                workspaceId,
                endedAt: null,
            },
            data: { endedAt: new Date() },
        });
    }

    private async endSession(sessionId: string) {
        await this.prisma.session.updateMany({
            where: { id: sessionId, endedAt: null },
            data: { endedAt: new Date() },
        });
    }

    async logout(sessionId: string) {
        await this.endSession(sessionId);
        this.audit('logout', { session: sessionId });

        return { message: 'Logged out successfully.' };
    }

    async me(role: AuthRole, id: string) {
        if (role === 'PM') {
            const pm = await this.prisma.pm.findUnique({
                where: { pmId: id },
                select: { ...PM_FIELDS, createdAt: true },
            });

            if (!pm) {
                throw new UnauthorizedException('Invalid or expired access token.');
            }

            return {
                user: {
                    ...toSessionUser(accountFromPm(pm)),
                    createdAt: pm.createdAt,
                },
            };
        }

        const user = await this.prisma.user.findUnique({
            where: { userId: id },
            select: { ...USER_FIELDS, createdAt: true },
        });

        if (!user) {
            throw new UnauthorizedException('Invalid or expired access token.');
        }

        return {
            user: {
                ...toSessionUser(accountFromUser(user)),
                pmId: user.pmId,
                createdAt: user.createdAt,
            },
        };
    }

    async listSessions(role: AuthRole, id: string, currentSessionId: string) {
        const sessions = await this.prisma.session.findMany({
            where: {
                ...ownerData(role, id),
                endedAt: null,
                expiresAt: { gt: new Date() },
            },
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                device: true,
                remembered: true,
                createdAt: true,
                lastSeenAt: true,
                expiresAt: true,
            },
        });

        return {
            sessions: sessions.map((session) => ({
                ...session,
                current: session.id === currentSessionId,
            })),
        };
    }

    async revokeSession(
        role: AuthRole,
        id: string,
        workspaceId: string,
        sessionId: string,
    ) {
        const session = await this.prisma.session.findFirst({
            where: { id: sessionId, ...ownerData(role, id), workspaceId },
            select: { id: true },
        });

        if (!session) {
            throw new NotFoundException('Session not found.');
        }

        await this.endSession(session.id);
        this.audit('session_revoked', { account: id, session: session.id });

        return { message: 'Session revoked.' };
    }

    // ---------------------------------------------------------------
    // Password change, recovery and reset (FR-AUTH-03, FR-AUTH-04)
    // ---------------------------------------------------------------

    // Also completes the mandatory first-login change of a temporary password.
    async changePassword(
        role: AuthRole,
        id: string,
        workspaceId: string,
        currentSessionId: string,
        dto: ChangePasswordDto,
    ) {
        const credential = await this.prisma.credential.findUnique({
            where: ownerData(role, id),
        });

        if (!credential) {
            throw new UnauthorizedException('User credentials not found.');
        }

        const isPasswordValid = await this.verifyPassword(
            dto.currentPassword,
            credential.passwordHash,
        );

        if (!isPasswordValid) {
            throw new UnauthorizedException('Current password is incorrect.');
        }

        if (dto.newPassword !== dto.confirmPassword) {
            throw new BadRequestException('Passwords do not match.');
        }

        if (dto.currentPassword === dto.newPassword) {
            throw new BadRequestException(
                'New password must be different from the current password.',
            );
        }

        const newPasswordHash = await this.hashPassword(dto.newPassword);

        await this.prisma.$transaction(async (tx) => {
            // Only overwrite the password that was verified above. If a PM reset
            // or an emailed link changed it meanwhile, nothing matches and the
            // whole change is rolled back instead of undoing that reset.
            const updated = await tx.credential.updateMany({
                where: { id: credential.id, passwordHash: credential.passwordHash },
                data: {
                    passwordHash: newPasswordHash,
                    passwordChangedAt: new Date(),
                },
            });

            if (updated.count === 0) {
                throw new ConflictException(
                    'Your password was changed meanwhile. Sign in again.',
                );
            }

            // An emailed link requested before this change must not work after it.
            await tx.authToken.updateMany({
                where: { ...ownerData(role, id), type: 'PASSWORD_RESET', usedAt: null },
                data: { usedAt: new Date() },
            });

            if (role === 'PM') {
                await tx.pm.update({
                    where: { pmId: id },
                    data: { mustChangePassword: false },
                });
            } else {
                await tx.user.update({
                    where: { userId: id },
                    data: { mustChangePassword: false },
                });
            }

            // Sign out every other device; keep the one that changed it.
            await tx.session.updateMany({
                where: {
                    ...ownerData(role, id),
                    workspaceId,
                    endedAt: null,
                    id: { not: currentSessionId },
                },
                data: { endedAt: new Date() },
            });

            await recordAuthEvent(tx, {
                type: 'auth.password_changed',
                workspaceId,
                account: { role, id },
                notification: {
                    category: SECURITY_CATEGORY,
                    title: 'Password changed',
                    message:
                        'Your password was changed and your other sessions were signed out. If this was not you, contact your PM.',
                },
            });
        });

        this.audit('password_changed', { account: id });

        return {
            message: 'Password changed successfully.',
        };
    }

    // The accounts an email address may reset the password of. Both tables,
    // case-insensitive, all workspaces. An account that cannot sign in
    // (an archived or departed user) is not eligible.
    private async findResetCandidates(email: string) {
        const where = {
            email: { equals: normalizeEmail(email), mode: 'insensitive' as const },
        };

        const [pms, users] = await Promise.all([
            this.prisma.pm.findMany({ where, select: PM_FIELDS, take: 2 }),
            this.prisma.user.findMany({ where, select: USER_FIELDS, take: 2 }),
        ]);

        return [
            ...pms.map((pm) => ({
                account: accountFromPm(pm),
                block: null,
            })),
            ...users.map((user) => ({
                account: accountFromUser(user),
                block: userSignInBlock(user),
            })),
        ];
    }

    // Runs after the request has been answered. It has its own catch, so a
    // failing provider can never reject an unhandled promise or change the answer.
    private async sendResetMail(account: Account, resetToken: string, baseUrl: string) {
        try {
            const result = await this.mailService.send({
                to: account.email,
                subject: 'Reset your BS23 Training Workspace password',
                text:
                    `Hello ${account.name},\n\n` +
                    'Use the link below to reset your password.\n\n' +
                    `${baseUrl}/reset-password?token=${resetToken}\n\n` +
                    'This link expires in 30 minutes and can be used once.',
            });

            logMailAttempt(this.logger, account.id, result);
        } catch {
            // Never reveal delivery problems to the requester; the operator sees one line.
            logMailAttempt(this.logger, account.id, 'exception');
        }
    }

    async forgotPassword(dto: ForgotPasswordDto) {
        const genericMessage =
            'If the account exists, a password reset link will be sent.';

        const candidates = await this.findResetCandidates(dto.workEmail);

        if (candidates.length > 1) {
            // Same email in more than one account (e.g. two workspaces): do not
            // guess whose password to reset. Needs an E10/E11 decision.
            // Ids only (never the email) so an operator can find and fix the rows.
            this.logger.warn(
                `Password reset skipped: one email matches more than one account (old data from before the global email rule). Needs an E10/E11 decision. accounts=${candidates.map((candidate) => candidate.account.id).join(',')}`,
            );
        }

        // Do not reveal whether an email is registered.
        if (candidates.length !== 1 || candidates[0].block) {
            return { message: genericMessage };
        }

        const { account } = candidates[0];
        const owner = ownerData(account.role, account.id);

        // Generate a cryptographically secure token; store only its hash.
        const resetToken = randomBytes(32).toString('hex');

        // One transaction: the old link is only invalidated if the new one is
        // stored, so a failure never leaves the account without a link.
        await this.prisma.$transaction(async (tx) => {
            await tx.authToken.updateMany({
                where: { ...owner, type: 'PASSWORD_RESET', usedAt: null },
                data: { usedAt: new Date() },
            });

            await tx.authToken.create({
                data: {
                    workspaceId: account.workspaceId,
                    ...owner,
                    type: 'PASSWORD_RESET',
                    tokenHash: sha256(resetToken),
                    expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
                },
            });
        });

        this.audit('password_reset_requested', { account: account.id });

        const baseUrl = this.webAppUrl();

        if (baseUrl) {
            // Not awaited: the answer must not depend on how long the mail
            // provider takes (a known and an unknown email take the same time
            // to the mail step, and a slow provider never delays the page).
            void this.sendResetMail(account, resetToken, baseUrl);
        }

        // The raw token is only returned when IDENTITY_EXPOSE_DEV_TOKENS=true
        // outside production, so the flow can be exercised without a mail
        // provider. By default it only travels by email.
        return this.exposeDevTokens()
            ? { message: genericMessage, resetToken }
            : { message: genericMessage };
    }

    // True when the account is gone, archived or departed (a PM has no such state).
    private async cannotSignIn(
        db: Pick<PrismaService, 'pm' | 'user'>,
        owner: { role: AuthRole; id: string },
    ): Promise<boolean> {
        if (owner.role === 'PM') {
            const pm = await db.pm.findUnique({
                where: { pmId: owner.id },
                select: { pmId: true },
            });

            return !pm;
        }

        const user = await db.user.findUnique({
            where: { userId: owner.id },
            select: { archivedAt: true, departureDate: true },
        });

        return !user || userSignInBlock(user) !== null;
    }

    // POST /auth/password/reset. The emailed link is the credential: random,
    // hashed at rest, 30 minutes, single use. It only accepts a PASSWORD_RESET
    // token; any other kind of token or value is refused.
    async resetPassword(dto: ResetPasswordDto) {
        const invalid = () =>
            new BadRequestException('Invalid or already used reset token.');

        const record = await this.prisma.authToken.findUnique({
            where: { tokenHash: sha256(dto.token) },
        });

        if (!record || record.type !== 'PASSWORD_RESET' || record.usedAt) {
            throw invalid();
        }

        if (record.expiresAt <= new Date()) {
            throw new BadRequestException('Password reset token has expired.');
        }

        // Checked before the token is spent, so the link stays usable.
        if (dto.newPassword !== dto.confirmPassword) {
            throw new BadRequestException('Passwords do not match.');
        }

        const owner = record.pmId
            ? { role: 'PM' as const, id: record.pmId }
            : record.userId
              ? { role: 'USER' as const, id: record.userId }
              : null;

        if (!owner) {
            throw invalid();
        }

        const newPasswordHash = await this.hashPassword(dto.newPassword);
        const ownerColumns = ownerData(owner.role, owner.id);
        const now = new Date();

        const outcome = await this.prisma.$transaction(async (tx) => {
            // Single-use claim: only one concurrent request can win this.
            const claimed = await tx.authToken.updateMany({
                where: {
                    id: record.id,
                    usedAt: null,
                    expiresAt: { gt: new Date() },
                },
                data: { usedAt: now },
            });

            if (claimed.count === 0) {
                throw invalid();
            }

            // A link requested before the account was archived or removed no
            // longer works. The link stays spent (the claim above is kept).
            if (await this.cannotSignIn(tx, owner)) {
                return 'refused' as const;
            }

            await tx.credential.upsert({
                where: ownerColumns,
                create: {
                    workspaceId: record.workspaceId,
                    ...ownerColumns,
                    passwordHash: newPasswordHash,
                    passwordChangedAt: now,
                },
                update: {
                    passwordHash: newPasswordHash,
                    passwordChangedAt: now,
                },
            });

            if (owner.role === 'PM') {
                await tx.pm.update({
                    where: { pmId: owner.id },
                    data: { mustChangePassword: false },
                });
            } else {
                await tx.user.update({
                    where: { userId: owner.id },
                    data: { mustChangePassword: false },
                });
            }

            // End existing sessions after a password reset.
            await tx.session.updateMany({
                where: { ...ownerColumns, endedAt: null },
                data: { endedAt: now },
            });

            await recordAuthEvent(tx, {
                type: 'auth.password_reset_completed',
                workspaceId: record.workspaceId,
                account: owner,
                notification: {
                    category: SECURITY_CATEGORY,
                    title: 'Password reset',
                    message:
                        'Your password was reset with an emailed link and all sessions were signed out. If this was not you, contact your PM.',
                },
            });

            return 'reset' as const;
        });

        if (outcome === 'refused') {
            this.audit(
                'password_reset_refused',
                { account: owner.id, reason: 'account_inactive' },
                'warn',
            );
            throw invalid();
        }

        this.audit('password_reset_completed', { account: owner.id });

        return { message: 'Password reset successfully.' };
    }
}
