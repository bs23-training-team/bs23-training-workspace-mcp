import type { AttendanceMode, Position, UserResource } from '../../generated/prisma/enums.js';
import type { MailService } from './mail.service.js';

/** Names used in the account email. */
export const POSITION_LABEL: Record<Position, string> = {
    FRONTEND: 'Frontend Developer',
    BACKEND: 'Backend Developer',
    FULLSTACK: 'Full-Stack Developer',
    QA: 'Quality Assurance',
    OTHER: 'Other',
};

export const RESOURCE_LABEL: Record<UserResource, string> = {
    TRAINEE: 'Trainee',
    CENTRAL_RND: 'Central RND',
    INDUSTRIAL_ATTACHMENT: 'Industrial Attachment',
    SBU: 'SBU',
};

/**
 * The "Your details" lines of the email to a new user. Add user and the user upload send the same lines, so both call this.
 * `onboardDate` and `departureDate` are YYYY-MM-DD texts; no departure date gives "Not set".
 */
export function newUserMailDetails(user: {
    teamNames: readonly string[];
    position: Position;
    customPosition?: string | null;
    resource: UserResource;
    attendanceMode: AttendanceMode;
    onboardDate: string;
    departureDate: string | null;
}): [label: string, value: string][] {
    return [
        ['Team', user.teamNames.length ? [...user.teamNames].sort().join(', ') : 'Not assigned yet'],
        ['Position', user.customPosition ?? POSITION_LABEL[user.position]],
        ['Resource', RESOURCE_LABEL[user.resource]],
        ['Attendance mode', user.attendanceMode === 'ONLINE' ? 'Online' : 'Physical'],
        ['Onboarding date', user.onboardDate],
        ['Departure date', user.departureDate ?? 'Not set'],
    ];
}

/**
 * The credentials email (PRD FR-AUTH-08: the PM learns whether the sign-in
 * email went out).
 *
 * It carries the account ID, the TEMPORARY password, the sign-in link and, for
 * a new user, their team and account details, so
 * the PM does not have to pass the password on by hand. A new PM is also told
 * to sign in with the email address (`signInWithEmail`). The first sign-in
 * forces the user to choose a new password. The mail body is never written to a
 * log (the console transport prints the masked recipient and the subject
 * only). Best effort: a delivery problem is never thrown to the caller.
 * `emailSent` is true only when a mail provider really accepted the message
 * (the development console transport and the disabled transport give false).
 */
export async function sendAccountCreatedMail(
    mail: Pick<MailService, 'send'>,
    baseUrl: string | null,
    account: {
        name: string;
        email: string;
        accountId: string;
        createdByPmId: string;
        temporaryPassword: string;
        signInWithEmail?: boolean;
        /** Extra "Label: value" lines, such as the teams of a new user. */
        details?: ReadonlyArray<readonly [label: string, value: string]>;
    },
): Promise<{ emailSent: boolean }> {
    const signIn = baseUrl ? `${baseUrl}/login` : 'the BS23 Training Workspace sign-in page';

    const details = (account.details ?? []).map(([label, value]) => `${label}: ${value}\n`).join('');

    try {
        const result = await mail.send({
            to: account.email,
            subject: 'Your BS23 Training Workspace account',
            text:
                `Hello ${account.name},\n\n` +
                `${account.createdByPmId} created an account for you.\n\n` +
                `Account ID: ${account.accountId}\n` +
                (account.signInWithEmail ? `Sign in with your email address: ${account.email}\n` : '') +
                `Temporary password: ${account.temporaryPassword}\n` +
                `Sign in at: ${signIn}\n\n` +
                (details ? `Your details\n${details}\n` : '') +
                'You will be asked to choose a new password the first time you sign in. ' +
                'Do not share this email.',
        });

        return { emailSent: result.delivered };
    } catch {
        return { emailSent: false };
    }
}
