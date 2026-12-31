import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { resolveMailProvider, type MailProviderName } from './mail-config.js';

export type MailMessage = {
    to: string;
    subject: string;
    text: string;
};

export type MailResult = {
    delivered: boolean;
    transport: MailProviderName;
};

/** One way of sending mail. An approved real provider implements this. */
export interface MailProvider {
    readonly name: MailProviderName;
    /** Resolves true only when the provider accepted the message for delivery. */
    send(message: MailMessage): Promise<boolean>;
}

/** "jane.doe@example.com" -> "j***@example.com". For logs only. */
export function maskEmail(address: string): string {
    const [local = '', domain = ''] = address.split('@');

    return `${local.slice(0, 1)}***@${domain}`;
}

/**
 * Development only. Logs that a mail would have been sent, never its body:
 * the body holds a single-use link, and SEC-09 forbids logging tokens.
 * (Use IDENTITY_EXPOSE_DEV_TOKENS=true to read tokens during development.)
 */
export class ConsoleMailProvider implements MailProvider {
    readonly name = 'console' as const;
    private readonly logger = new Logger('MailService');

    async send(message: MailMessage): Promise<boolean> {
        this.logger.log(
            `[dev mail] not delivered, console transport: to=${maskEmail(message.to)} subject="${message.subject}"`,
        );

        return false;
    }
}

/** Sends nothing. Used until a mail provider is approved. */
export class DisabledMailProvider implements MailProvider {
    readonly name = 'disabled' as const;
    private readonly logger = new Logger('MailService');

    async send(message: MailMessage): Promise<boolean> {
        this.logger.warn(
            `Email delivery is disabled; a message "${message.subject}" was not sent.`,
        );

        return false;
    }
}

export const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
const SENDER_NAME = 'BS23 Training Workspace';
const SEND_TIMEOUT_MS = 10_000;

/**
 * Brevo answers an error with JSON like {"code":"unauthorized","message":"..."}.
 * Only a short, plain "code" string is kept (for example `unauthorized`), as
 * " code=<value>". The message text and the rest of the body are dropped.
 */
async function providerErrorCode(response: Response): Promise<string> {
    try {
        const body: unknown = await response.json();
        const code = (body as { code?: unknown } | null)?.code;

        return typeof code === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(code)
            ? ` code=${code}`
            : '';
    } catch {
        return '';
    }
}

/**
 * Real delivery through Brevo's HTTPS API. A failure is logged with the masked
 * recipient, the HTTP status and Brevo's short error code only: never the body (it can hold a temporary
 * password or a single-use link), the API key or the provider's reply.
 */
export class BrevoMailProvider implements MailProvider {
    readonly name = 'brevo' as const;
    private readonly logger = new Logger('MailService');

    constructor(
        private readonly options: { apiKey: string; from: string },
        private readonly request: typeof fetch = fetch,
    ) { }

    async send(message: MailMessage): Promise<boolean> {
        let reason: string;

        try {
            const response = await this.request(BREVO_SEND_URL, {
                method: 'POST',
                headers: {
                    'api-key': this.options.apiKey,
                    'content-type': 'application/json',
                    accept: 'application/json',
                },
                body: JSON.stringify({
                    sender: { name: SENDER_NAME, email: this.options.from },
                    to: [{ email: message.to }],
                    subject: message.subject,
                    textContent: message.text,
                }),
                signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
            });

            if (response.ok) {
                return true;
            }
            reason = `HTTP ${response.status}${await providerErrorCode(response)}`;
        } catch {
            reason = 'request failed';
        }

        this.logger.warn(
            `Email not sent (${reason}): to=${maskEmail(message.to)} subject="${message.subject}"`,
        );

        return false;
    }
}

function createMailProvider(
    name: MailProviderName,
    options: { apiKey?: string; from?: string } = {},
): MailProvider {
    if (name === 'brevo') {
        return new BrevoMailProvider({
            apiKey: options.apiKey?.trim() ?? '',
            from: options.from?.trim() ?? '',
        });
    }

    return name === 'console'
        ? new ConsoleMailProvider()
        : new DisabledMailProvider();
}

/**
 * Outgoing-mail seam for the identity module. Which provider runs is decided
 * by MAIL_PROVIDER (see mail-config.ts). Only `brevo` delivers: with `console`
 * or `disabled` `delivered` is always false.
 */
@Injectable()
export class MailService {
    private readonly provider: MailProvider;

    constructor(config: ConfigService) {
        const { name } = resolveMailProvider({
            MAIL_PROVIDER: config.get<string>('MAIL_PROVIDER'),
            NODE_ENV: config.get<string>('NODE_ENV') ?? process.env.NODE_ENV,
        });

        this.provider = createMailProvider(name, {
            apiKey: config.get<string>('BREVO_API_KEY'),
            from: config.get<string>('MAIL_FROM'),
        });
    }

    /** False when MAIL_PROVIDER=disabled: callers with an optional notice skip it instead of logging a warning. */
    isEnabled(): boolean {
        return this.provider.name !== 'disabled';
    }

    async send(message: MailMessage): Promise<MailResult> {
        const delivered = await this.provider.send(message);

        return { delivered, transport: this.provider.name };
    }
}
