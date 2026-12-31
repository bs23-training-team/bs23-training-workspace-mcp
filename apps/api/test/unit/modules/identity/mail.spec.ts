import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { vi } from 'vitest';

import { identityConfigCheck } from '../../../../src/modules/identity/identity.module.js';
import { resolveMailProvider } from '../../../../src/modules/identity/mail-config.js';
import {
    BREVO_SEND_URL,
    BrevoMailProvider,
    ConsoleMailProvider,
    DisabledMailProvider,
    MailService,
    maskEmail,
} from '../../../../src/modules/identity/mail.service.js';

describe('resolveMailProvider', () => {
    it('defaults to console in development', () => {
        expect(resolveMailProvider({})).toEqual({ name: 'console', problems: [] });
    });

    it('refuses to start in production when MAIL_PROVIDER is unset or blank, naming the variable only', () => {
        for (const MAIL_PROVIDER of [undefined, '', '  ']) {
            const { problems } = resolveMailProvider({ NODE_ENV: 'production', MAIL_PROVIDER });
            expect(problems.filter((p) => p.level === 'error').map((p) => p.message)).toEqual(['MAIL_PROVIDER is not set.']);
        }
    });

    it('accepts an explicit disabled in production, with a warning', () => {
        const production = resolveMailProvider({ NODE_ENV: 'production', MAIL_PROVIDER: 'disabled' });
        expect(production.name).toBe('disabled');
        expect(production.problems).toHaveLength(1);
        expect(production.problems[0].level).toBe('warning');
    });

    it('refuses the console transport in production and unknown providers anywhere', () => {
        const consoleInProd = resolveMailProvider({ NODE_ENV: 'production', MAIL_PROVIDER: 'console' });
        expect(consoleInProd.problems.some((p) => p.level === 'error')).toBe(true);

        const unknown = resolveMailProvider({ MAIL_PROVIDER: 'sendgrid' });
        expect(unknown.problems.some((p) => p.level === 'error')).toBe(true);
    });

    it('accepts brevo only with an API key and a sender address, and never repeats the values', () => {
        const ready = resolveMailProvider({
            NODE_ENV: 'production',
            MAIL_PROVIDER: 'brevo',
            BREVO_API_KEY: 'test-key',
            MAIL_FROM: 'noreply@example.com',
        });
        expect(ready).toEqual({ name: 'brevo', problems: [] });

        const missing = resolveMailProvider({ MAIL_PROVIDER: 'brevo', MAIL_FROM: 'not-an-address' });
        expect(missing.problems.map((p) => p.level)).toEqual(['error', 'error']);
        expect(JSON.stringify(missing.problems)).not.toContain('not-an-address');
    });

    it('is case-insensitive and ignores blanks', () => {
        expect(resolveMailProvider({ MAIL_PROVIDER: ' Disabled ' }).name).toBe('disabled');
        expect(resolveMailProvider({ MAIL_PROVIDER: '  ' }).name).toBe('console');
    });
});

describe('identity start-up check', () => {
    const secrets = { JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40), WEB_APP_URL: 'https://app.example.com' };
    const check = (env: Record<string, string>) => identityConfigCheck.useFactory(new ConfigService({ ...secrets, ...env }));

    it('stops the API in production when MAIL_PROVIDER is unset', () => {
        expect(() => check({ NODE_ENV: 'production' })).toThrow('MAIL_PROVIDER is not set.');
    });

    it('starts in production with MAIL_PROVIDER=disabled', () => {
        expect(check({ NODE_ENV: 'production', MAIL_PROVIDER: 'disabled' })).toBe(true);
    });
});

describe('mail providers', () => {
    const message = {
        to: 'jane.doe@example.com',
        subject: 'Reset your password',
        text: 'Open https://app.example/reset-password?token=SECRETTOKEN123 now',
    };

    function capture(run: () => Promise<unknown>) {
        const lines: string[] = [];
        const record = (m: unknown) => {
            lines.push(String(m));
        };
        const spies = [
            vi.spyOn(Logger.prototype, 'log').mockImplementation(record),
            vi.spyOn(Logger.prototype, 'warn').mockImplementation(record),
        ];

        return run()
            .then(() => lines.join('\n'))
            .finally(() => {
                for (const spy of spies) spy.mockRestore();
            });
    }

    it('the console provider never logs the body, the token or the full address', async () => {
        const output = await capture(() => new ConsoleMailProvider().send(message));

        expect(output).toContain('j***@example.com');
        expect(output).not.toContain('SECRETTOKEN123');
        expect(output).not.toContain('jane.doe');
    });

    it('the disabled provider sends nothing and logs no address or body', async () => {
        let delivered: boolean | undefined;
        const output = await capture(async () => {
            delivered = await new DisabledMailProvider().send(message);
        });

        expect(delivered).toBe(false);
        expect(output).not.toContain('SECRETTOKEN123');
        expect(output).not.toContain('jane.doe');
    });

    const brevo = (request: typeof fetch) =>
        new BrevoMailProvider({ apiKey: 'test-key', from: 'noreply@example.com' }, request);

    it('the brevo provider posts the message to the HTTPS API and reports an accepted one', async () => {
        const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 201 }));

        await expect(brevo(request).send(message)).resolves.toBe(true);

        const [url, init] = request.mock.calls[0]!;
        expect(url).toBe(BREVO_SEND_URL);
        expect(init?.headers).toMatchObject({ 'api-key': 'test-key' });
        expect(JSON.parse(init?.body as string)).toEqual({
            sender: { name: 'BS23 Training Workspace', email: 'noreply@example.com' },
            to: [{ email: message.to }],
            subject: message.subject,
            textContent: message.text,
        });
    });

    it('the brevo provider logs the HTTP status and a short error code, never the message, body or address', async () => {
        const body = JSON.stringify({ code: 'unauthorized', message: 'Key test-key is not allowed for jane.doe@example.com from this IP' });
        const refused = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status: 401 }));
        const noCode = vi.fn<typeof fetch>().mockResolvedValue(new Response('<html>oops test-key</html>', { status: 502 }));
        const longCode = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(JSON.stringify({ code: 'x'.repeat(200) + ' jane.doe@example.com' }), { status: 400 }),
        );

        const output = await capture(async () => {
            expect(await brevo(refused).send(message)).toBe(false);
            expect(await brevo(noCode).send(message)).toBe(false);
            expect(await brevo(longCode).send(message)).toBe(false);
        });

        expect(output).toContain('HTTP 401 code=unauthorized');
        expect(output).toMatch(/HTTP 502\)/);
        expect(output).toMatch(/HTTP 400\)/);
        for (const secret of ['test-key', 'jane.doe', 'not allowed', 'oops', 'SECRETTOKEN123']) {
            expect(output).not.toContain(secret);
        }
    });

    it('the brevo provider reports a refusal or a network failure as not sent, without logging secrets', async () => {
        const refused = vi.fn<typeof fetch>().mockResolvedValue(new Response('bad key test-key', { status: 401 }));
        const offline = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'));

        const output = await capture(async () => {
            expect(await brevo(refused).send(message)).toBe(false);
            expect(await brevo(offline).send(message)).toBe(false);
        });

        expect(output).toContain('HTTP 401');
        expect(output).toContain('j***@example.com');
        for (const secret of ['SECRETTOKEN123', 'test-key', 'jane.doe']) {
            expect(output).not.toContain(secret);
        }
    });

    it('MailService reports delivery as not delivered for the console and disabled providers', async () => {
        const dev = new MailService(new ConfigService({ MAIL_PROVIDER: 'console' }));
        const off = new MailService(new ConfigService({ MAIL_PROVIDER: 'disabled' }));

        const quiet = await capture(async () => {
            expect(await dev.send(message)).toEqual({ delivered: false, transport: 'console' });
            expect(await off.send(message)).toEqual({ delivered: false, transport: 'disabled' });
        });
        expect(quiet).not.toContain('SECRETTOKEN123');
    });

    it('maskEmail keeps only the first letter and the domain', () => {
        expect(maskEmail('a@b.co')).toBe('a***@b.co');
    });
});
