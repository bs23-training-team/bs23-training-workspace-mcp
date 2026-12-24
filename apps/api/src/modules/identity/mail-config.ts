/**
 * Mail provider selection and startup checks (E01).
 *
 * Three providers exist:
 *
 *   brevo     real delivery through Brevo's HTTPS API (port 443, so it also
 *             works on hosts that block SMTP). Needs BREVO_API_KEY and
 *             MAIL_FROM (a sender verified in Brevo).
 *   console   development only. Prints a one-line notice (recipient masked,
 *             NO message body, so no link or token ever reaches the log).
 *   disabled  sends nothing; sign-in and reset emails are NOT delivered. In
 *             production it must be chosen explicitly: an unset MAIL_PROVIDER
 *             stops the API at start.
 *
 * Another provider is added as one more MailProvider class in
 * mail.service.ts plus a new name here and its own environment variables
 * (documented in the README). Nothing else in the identity module changes.
 *
 * Pure function: it never returns values, only variable names and rules.
 */

import { isEmailFormat } from './email.js';

const MAIL_PROVIDER_NAMES = ['console', 'disabled', 'brevo'] as const;
export type MailProviderName = (typeof MAIL_PROVIDER_NAMES)[number];

export type MailConfigProblem = { level: 'error' | 'warning'; message: string };

export type MailConfigEnv = {
    MAIL_PROVIDER?: string;
    NODE_ENV?: string;
    BREVO_API_KEY?: string;
    MAIL_FROM?: string;
};

export function resolveMailProvider(env: MailConfigEnv): {
    name: MailProviderName;
    problems: MailConfigProblem[];
} {
    const production = env.NODE_ENV === 'production';
    const requested = env.MAIL_PROVIDER?.trim().toLowerCase() || undefined;
    const problems: MailConfigProblem[] = [];
    let name: MailProviderName = production ? 'disabled' : 'console';

    // A hosted deploy must choose how mail is handled (disabled is a valid choice), so a forgotten variable cannot pass for one.
    if (production && requested === undefined) {
        problems.push({ level: 'error', message: 'MAIL_PROVIDER is not set.' });
    }

    if (requested !== undefined) {
        if ((MAIL_PROVIDER_NAMES as readonly string[]).includes(requested)) {
            name = requested as MailProviderName;
        } else {
            problems.push({
                level: 'error',
                message: `MAIL_PROVIDER must be one of: ${MAIL_PROVIDER_NAMES.join(', ')} .`,
            });
        }
    }

    if (production && name === 'console') {
        problems.push({
            level: 'error',
            message: 'MAIL_PROVIDER=console is not allowed in production.',
        });
    }

    if (name === 'brevo') {
        if (!env.BREVO_API_KEY?.trim()) {
            problems.push({ level: 'error', message: 'MAIL_PROVIDER=brevo needs BREVO_API_KEY.' });
        }
        if (!isEmailFormat(env.MAIL_FROM?.trim() ?? '')) {
            problems.push({
                level: 'error',
                message: 'MAIL_PROVIDER=brevo needs MAIL_FROM, a sender email address verified in Brevo.',
            });
        }
    }

    if (name === 'disabled') {
        problems.push({
            level: 'warning',
            message:
                'Email delivery is disabled (no mail provider is configured): sign-in and password-reset emails are NOT sent.',
        });
    }

    return { name, problems };
}
