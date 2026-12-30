import type { Logger } from '@nestjs/common';

import type { MailResult } from './mail.service.js';

/**
 * One log line per mail attempt for an account (password reset link, PM reset
 * notice, the account email of the user upload). It says whether the provider
 * accepted the message, never what was in it: no address, no token, no link, no
 * password.
 *
 *   security_event=password_reset_mail account=BS23001 delivered=true transport=brevo
 *   security_event=password_reset_mail account=BS23001 delivered=false reason=exception
 *
 * `event` names the line. It is `password_reset_mail` unless a caller gives its own
 * (the user upload logs `import_account_mail`), so the existing callers are unchanged.
 */
export function logMailAttempt(
    logger: Logger,
    accountId: string,
    outcome: MailResult | 'exception',
    kind?: string,
    event = 'password_reset_mail',
) {
    const suffix = kind ? ` kind=${kind}` : '';

    if (outcome === 'exception') {
        logger.warn(
            `security_event=${event} account=${accountId} delivered=false reason=exception${suffix}`,
        );
        return;
    }

    const line = `security_event=${event} account=${accountId} delivered=${outcome.delivered} transport=${outcome.transport}${suffix}`;

    if (outcome.delivered) {
        logger.log(line);
    } else {
        logger.warn(line);
    }
}
