import { createHash } from 'node:crypto';

import { HttpException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';

import { FakeRateLimitPrisma } from '../../../support/fake-rate-limit-prisma.js';
import { RATE_LIMIT_KEY } from '../../../../src/modules/identity/decorators/rate-limit.decorator.js';
import { RateLimitGuard } from '../../../../src/modules/identity/guards/rate-limit.guard.js';
import {
    AuthRateLimitStore,
    DEFAULT_RATE_LIMITS,
    RateLimitStore,
    envNames,
    resolveRateLimits,
    type RateLimitPolicyName,
} from '../../../../src/modules/identity/rate-limit.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describe('AuthRateLimitStore (the database counters, on a fake Prisma)', () => {
    // The fake plays the database clock; the test moves it by hand.
    let now = 1_000_000;
    let db: FakeRateLimitPrisma;
    let store: AuthRateLimitStore;

    beforeEach(() => {
        now = 1_000_000;
        db = new FakeRateLimitPrisma(() => now);
        store = new AuthRateLimitStore(db.asPrisma());
    });

    it('allows up to the limit, then refuses until the window ends', async () => {
        for (let i = 1; i <= 3; i += 1) {
            expect(await store.hit('k', 3, 1000)).toMatchObject({ allowed: true, remaining: 3 - i });
        }

        now += 500;
        const refused = await store.hit('k', 3, 1000);

        expect(refused).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 1 });
    });

    it('starts a new window when the old one is over, and the new window is a full one', async () => {
        await store.hit('k', 1, 10_000);
        expect((await store.hit('k', 1, 10_000)).allowed).toBe(false);

        now += 10_000; // the window ends exactly now: it is over
        expect(await store.hit('k', 1, 10_000)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 10 });
        expect((await store.hit('k', 1, 10_000)).allowed).toBe(false);
    });

    it('keeps the window of the first hit: later hits do not extend it', async () => {
        const first = await store.hit('k', 1, 90_000);
        expect(first.retryAfterSeconds).toBe(90);

        now += 30_000;
        expect((await store.hit('k', 1, 90_000)).retryAfterSeconds).toBe(60);

        now += 59_001;
        expect((await store.hit('k', 1, 90_000)).retryAfterSeconds).toBe(1);
    });

    it('answers a retry time of at least one second and never more than the window', async () => {
        await store.hit('k', 1, 5_000);
        now += 4_999; // 1 ms left
        expect((await store.hit('k', 1, 5_000)).retryAfterSeconds).toBe(1);
        expect((await store.hit('fresh', 1, 5_000)).retryAfterSeconds).toBe(5);
    });

    it('counts keys separately', async () => {
        await store.hit('a', 1, 1000);
        expect((await store.hit('a', 1, 1000)).allowed).toBe(false);
        expect((await store.hit('b', 1, 1000)).allowed).toBe(true);
    });

    it('stores only the SHA-256 hex of the key, never the raw IP or identifier', async () => {
        const key = 'login|203.0.113.7|0123456789abcdef';

        await store.hit(key, 10, 900_000);

        expect([...db.buckets.keys()]).toEqual([sha256(key)]);
        expect([...db.buckets.keys()][0]).toMatch(/^[0-9a-f]{64}$/);
        const everything = JSON.stringify([...db.buckets.keys()]) + JSON.stringify(db.statements);
        expect(everything).not.toContain('203.0.113.7');
        expect(everything).not.toContain('0123456789abcdef');
    });

    it('sends ONE statement per hit, with the key and the window bound as parameters', async () => {
        const key = 'login|203.0.113.7|0123456789abcdef';

        await store.hit(key, 10, 900_000);

        expect(db.statements).toHaveLength(1);
        const { sql, values } = db.statements[0]!;
        expect(values).toEqual([sha256(key), 900_000]);
        expect(sql).not.toContain(key);
        expect(sql).toContain('INSERT INTO "AuthRateLimitBucket"');
        expect(sql).toContain('ON CONFLICT ("key") DO UPDATE');
        expect(sql).toContain('RETURNING');
        expect(sql).toContain('now()');
    });

    it('does not catch a database error', async () => {
        db.failWith = new Error('connection refused');

        await expect(store.hit('k', 1, 1000)).rejects.toThrow('connection refused');
        await expect(store.deleteExpired()).rejects.toThrow('connection refused');
    });

    describe('deleteExpired', () => {
        it('deletes only the rows whose window is over and says how many', async () => {
            await store.hit('over-1', 5, 1_000);
            await store.hit('over-2', 5, 2_000);
            await store.hit('live', 5, 60_000);
            await store.hit('ends-now', 5, 3_000);

            now += 3_000; // over-1 and over-2 ended before now; ends-now ends exactly now (not older than now); live is far away
            const live = db.buckets.get(sha256('live'))!;
            const endsNow = db.buckets.get(sha256('ends-now'))!;

            expect(await store.deleteExpired()).toBe(2);
            expect([...db.buckets.keys()].sort()).toEqual([sha256('ends-now'), sha256('live')].sort());
            expect(db.buckets.get(sha256('live'))).toBe(live);
            expect(db.buckets.get(sha256('ends-now'))).toBe(endsNow);
            expect(await store.deleteExpired()).toBe(0);
        });

        it('sends one DELETE statement that compares with the database clock', async () => {
            await store.deleteExpired();

            expect(db.statements).toHaveLength(1);
            expect(db.statements[0]!.sql).toContain('DELETE FROM "AuthRateLimitBucket" WHERE "resetAt" < now()');
            expect(db.statements[0]!.values).toEqual([]);
        });
    });
});

describe('RateLimitStore (in memory, for the limits that are not about signing in)', () => {
    it('allows up to the limit, then refuses until the window ends', () => {
        const store = new RateLimitStore();

        for (let i = 1; i <= 3; i += 1) {
            expect(store.hit('k', 3, 1000, 0).allowed).toBe(true);
        }
        const refused = store.hit('k', 3, 1000, 500);
        expect(refused.allowed).toBe(false);
        expect(refused.retryAfterSeconds).toBe(1);

        expect(store.hit('k', 3, 1000, 1001).allowed).toBe(true);
    });

    it('counts keys separately', () => {
        const store = new RateLimitStore();

        store.hit('a', 1, 1000, 0);
        expect(store.hit('a', 1, 1000, 1).allowed).toBe(false);
        expect(store.hit('b', 1, 1000, 1).allowed).toBe(true);
    });

    it('stays bounded: expired keys go first, then the oldest', () => {
        const store = new RateLimitStore(3);

        store.hit('a', 1, 10_000, 0);
        store.hit('b', 1, 100, 1); // the only one that expires
        store.hit('c', 1, 10_000, 2);
        store.hit('d', 1, 10_000, 500); // full: b has expired and is swept, so the oldest (a) is kept
        expect(store.hit('a', 1, 10_000, 501).allowed).toBe(false);
        expect(store.hit('c', 1, 10_000, 501).allowed).toBe(false);

        const tight = new RateLimitStore(2);
        tight.hit('a', 1, 10_000, 0);
        tight.hit('b', 1, 10_000, 1);
        tight.hit('c', 1, 10_000, 2); // nothing expired: the oldest (a) is dropped
        expect(tight.hit('b', 1, 10_000, 3).allowed).toBe(false);
        expect(tight.hit('c', 1, 10_000, 3).allowed).toBe(false);
        expect(tight.hit('a', 1, 10_000, 4)).toMatchObject({ allowed: true, remaining: 0 }); // a starts again
    });
});

describe('resolveRateLimits', () => {
    it('uses the proposed defaults', () => {
        const { policies, problems } = resolveRateLimits(() => undefined);

        expect(problems).toHaveLength(0);
        expect(policies.login).toEqual({ limit: 10, windowSeconds: 900, by: 'ip+identifier' });
        expect(policies['password-reset'].limit).toBe(DEFAULT_RATE_LIMITS['password-reset'].limit);
    });

    it('covers the account-provisioning routes and has no email-verification policy (SEC-06)', () => {
        const { policies } = resolveRateLimits(() => undefined);

        expect(policies['account-provision']).toEqual({ limit: 60, windowSeconds: 3600, by: 'ip' });
        expect(envNames('account-provision').max).toBe('AUTH_RATE_LIMIT_ACCOUNT_PROVISION_MAX');
        expect(policies['account-password-reset']).toEqual({ limit: 30, windowSeconds: 3600, by: 'ip' });
        expect(envNames('account-password-reset').max).toBe('AUTH_RATE_LIMIT_ACCOUNT_PASSWORD_RESET_MAX');
        expect(Object.keys(policies).filter((name) => name.startsWith('email-verify'))).toEqual([]);
        expect(Object.keys(policies)).not.toContain('invitation-activate');
    });

    it('applies environment overrides', () => {
        const names = envNames('password-forgot-ip');
        expect(names).toEqual({
            max: 'AUTH_RATE_LIMIT_PASSWORD_FORGOT_IP_MAX',
            window: 'AUTH_RATE_LIMIT_PASSWORD_FORGOT_IP_WINDOW_SECONDS',
        });

        const { policies } = resolveRateLimits((v) =>
            v === names.max ? '3' : v === names.window ? '60' : undefined,
        );
        expect(policies['password-forgot-ip']).toMatchObject({ limit: 3, windowSeconds: 60 });
    });

    it('has a per-identifier policy for login (10 per 900 s) and forgot-password (10 per 3600 s)', () => {
        const { policies } = resolveRateLimits(() => undefined);

        expect(policies['login-account']).toEqual({ limit: 10, windowSeconds: 900, by: 'identifier' });
        expect(policies['password-forgot-account']).toEqual({ limit: 10, windowSeconds: 3600, by: 'identifier' });
    });

    it('derives the environment variable names of the two account policies and applies the overrides', () => {
        expect(envNames('login-account')).toEqual({
            max: 'AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX',
            window: 'AUTH_RATE_LIMIT_LOGIN_ACCOUNT_WINDOW_SECONDS',
        });
        expect(envNames('password-forgot-account')).toEqual({
            max: 'AUTH_RATE_LIMIT_PASSWORD_FORGOT_ACCOUNT_MAX',
            window: 'AUTH_RATE_LIMIT_PASSWORD_FORGOT_ACCOUNT_WINDOW_SECONDS',
        });

        const env: Record<string, string> = {
            AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX: '4',
            AUTH_RATE_LIMIT_LOGIN_ACCOUNT_WINDOW_SECONDS: '30',
            AUTH_RATE_LIMIT_PASSWORD_FORGOT_ACCOUNT_MAX: '6',
        };
        const { policies, problems } = resolveRateLimits((v) => env[v]);

        expect(problems).toHaveLength(0);
        expect(policies['login-account']).toMatchObject({ limit: 4, windowSeconds: 30, by: 'identifier' });
        expect(policies['password-forgot-account']).toMatchObject({ limit: 6, windowSeconds: 3600 });
        expect(resolveRateLimits((v) => (v === 'AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX' ? 'x' : undefined)).problems[0].message).toContain(
            'AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX',
        );
    });

    it('reports an invalid override as an error (the API will not start) and names only the variable', () => {
        const { problems } = resolveRateLimits((v) => (v === 'AUTH_RATE_LIMIT_LOGIN_MAX' ? 'abc' : undefined));

        expect(problems).toHaveLength(1);
        expect(problems[0]).toMatchObject({ level: 'error' });
        expect(problems[0].message).toContain('AUTH_RATE_LIMIT_LOGIN_MAX');
        expect(problems[0].message).not.toContain('abc');
        expect(resolveRateLimits((v) => (v.endsWith('_MAX') ? '0' : undefined)).problems.length).toBeGreaterThan(0);
    });
});

describe('RateLimitGuard', () => {
    function makeGuard(env: Record<string, string> = {}) {
        const handler = () => undefined;
        const reflector = {
            getAllAndOverride: (key: string, targets: unknown[]) =>
                key === RATE_LIMIT_KEY && targets[0] === handler ? currentPolicies : undefined,
        };
        let currentPolicies: RateLimitPolicyName[] | undefined = ['login', 'login-ip'];
        const db = new FakeRateLimitPrisma();
        const guard = new RateLimitGuard(reflector as never, new ConfigService(env), new AuthRateLimitStore(db.asPrisma()));
        const headers: Record<string, string> = {};

        const call = (ip: string, body: unknown = { identifier: 'pm@example.com' }) =>
            guard.canActivate({
                getHandler: () => handler,
                getClass: () => undefined,
                switchToHttp: () => ({
                    getRequest: () => ({ ip, body }),
                    getResponse: () => ({ setHeader: (k: string, v: string) => (headers[k] = v) }),
                }),
            } as never);

        return {
            call,
            headers,
            db,
            setPolicies: (names: RateLimitPolicyName[] | undefined) => {
                currentPolicies = names;
            },
        };
    }

    const refused = async (run: () => Promise<unknown>) => {
        try {
            await run();
        } catch (error) {
            return error as HttpException;
        }
        return null;
    };

    /** The counters in the fake table, in the order they were first written. */
    const counts = (db: FakeRateLimitPrisma) => [...db.buckets.values()].map((bucket) => bucket.count);

    it('lets a route without a policy through, without touching the database', async () => {
        const { call, setPolicies, db } = makeGuard();
        setPolicies(undefined);

        for (let i = 0; i < 100; i += 1) {
            expect(await call('1.1.1.1')).toBe(true);
        }
        expect(db.statements).toHaveLength(0);
    });

    it('refuses the 11th login attempt for one identifier with 429 and Retry-After (default limit 10)', async () => {
        const { call, headers } = makeGuard();

        for (let i = 1; i <= 10; i += 1) {
            expect(await call('1.1.1.1')).toBe(true);
        }
        const error = await refused(() => call('1.1.1.1'));

        expect(error).toBeInstanceOf(HttpException);
        expect(error?.getStatus()).toBe(429);
        expect((error?.getResponse() as Record<string, unknown> | undefined)?.message).toBe('Too many attempts. Try again later.');
        expect(Number(headers['Retry-After'])).toBeGreaterThan(0);
        expect(Number(headers['Retry-After'])).toBeLessThanOrEqual(DEFAULT_RATE_LIMITS.login.windowSeconds);
        expect((error?.getResponse() as Record<string, unknown> | undefined)?.retryAfterSeconds).toBe(Number(headers['Retry-After']));
    });

    it('counts the identifier case-insensitively, and another identifier or another IP separately', async () => {
        const { call } = makeGuard({ AUTH_RATE_LIMIT_LOGIN_MAX: '2' });

        await call('1.1.1.1', { identifier: 'Pm@Example.com' });
        await call('1.1.1.1', { identifier: ' pm@example.com ' });
        expect((await refused(() => call('1.1.1.1', { identifier: 'PM@EXAMPLE.COM' })))?.getStatus()).toBe(429);

        expect(await call('1.1.1.1', { identifier: 'other@example.com' })).toBe(true);
        expect(await call('2.2.2.2', { identifier: 'pm@example.com' })).toBe(true);
    });

    it('also limits one IP across many identifiers (credential stuffing)', async () => {
        const { call } = makeGuard({ AUTH_RATE_LIMIT_LOGIN_IP_MAX: '5' });

        for (let i = 0; i < 5; i += 1) {
            await call('3.3.3.3', { identifier: `user${i}@example.com` });
        }
        expect((await refused(() => call('3.3.3.3', { identifier: 'brand-new@example.com' })))?.getStatus()).toBe(429);
    });

    it('starts counting again when the window is over', async () => {
        vi.useFakeTimers();
        try {
            const { call } = makeGuard({ AUTH_RATE_LIMIT_LOGIN_MAX: '1', AUTH_RATE_LIMIT_LOGIN_WINDOW_SECONDS: '60' });

            expect(await call('1.1.1.1')).toBe(true);
            expect((await refused(() => call('1.1.1.1')))?.getStatus()).toBe(429);

            vi.advanceTimersByTime(60_000);
            expect(await call('1.1.1.1')).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    describe('what is counted and which policy answers', () => {
        it('counts every listed policy, and the first one in the list that is over its limit answers', async () => {
            const lines: string[] = [];
            const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
                lines.push(String(message));
            });

            try {
                // login: 1 per 900 s, login-ip: 1 per 60 s. The second request is over BOTH limits.
                const made = makeGuard({
                    AUTH_RATE_LIMIT_LOGIN_MAX: '1',
                    AUTH_RATE_LIMIT_LOGIN_IP_MAX: '1',
                    AUTH_RATE_LIMIT_LOGIN_IP_WINDOW_SECONDS: '60',
                });
                made.setPolicies(['login', 'login-ip', 'login-account']);

                expect(await made.call('1.1.1.1')).toBe(true);
                expect(counts(made.db)).toEqual([1, 1, 1]); // all three counted

                const first = await refused(() => made.call('1.1.1.1'));
                expect(first?.getStatus()).toBe(429);
                expect(counts(made.db)).toEqual([2, 2, 2]); // all three counted again, although the first one blocks
                expect(first?.getResponse()).toMatchObject({ retryAfterSeconds: 900 });
                expect(made.headers['Retry-After']).toBe('900');

                // The same request with the list the other way round: login-ip is first now, and it answers.
                made.setPolicies(['login-ip', 'login', 'login-account']);
                const second = await refused(() => made.call('1.1.1.1'));
                expect(second?.getResponse()).toMatchObject({ retryAfterSeconds: 60 });
                expect(made.headers['Retry-After']).toBe('60');
                expect(counts(made.db)).toEqual([3, 3, 3]);
            } finally {
                warn.mockRestore();
            }

            expect(lines).toEqual([
                'security_event=rate_limited policy=login ip=1.1.1.1',
                'security_event=rate_limited policy=login-ip ip=1.1.1.1',
            ]);
        });

        it('stores hashed keys only: no raw IP, no raw identifier', async () => {
            const { call, db, setPolicies } = makeGuard();
            setPolicies(['login', 'login-ip', 'login-account']);

            await call('203.0.113.7', { identifier: 'Secret.Person@example.com' });

            expect(db.buckets.size).toBe(3);
            for (const key of db.buckets.keys()) {
                expect(key).toMatch(/^[0-9a-f]{64}$/);
            }
            const everything = JSON.stringify([...db.buckets.keys()]) + JSON.stringify(db.statements);
            expect(everything).not.toContain('203.0.113.7');
            expect(everything.toLowerCase()).not.toContain('secret.person');
            // The key is built as before: name|ip|identifier, with the identifier lower-cased and cut to 16 hex characters.
            const identifier = sha256('secret.person@example.com').slice(0, 16);
            expect([...db.buckets.keys()].sort()).toEqual(
                [sha256(`login|203.0.113.7|${identifier}`), sha256('login-ip|203.0.113.7'), sha256(`login-account|${identifier}`)].sort(),
            );
        });

        it('does not catch a database error: the request fails with that error, not with a 429', async () => {
            const { call, db } = makeGuard();
            db.failWith = new Error('connection refused');

            const error = await refused(() => call('1.1.1.1'));

            expect(error).toBeInstanceOf(Error);
            expect(error).not.toBeInstanceOf(HttpException);
            expect(error?.message).toBe('connection refused');
        });
    });

    describe('per-identifier policies (no IP in the key)', () => {
        it('the same identifier from different IPs shares one bucket, then 429 (default 10)', async () => {
            const { call, setPolicies } = makeGuard();
            setPolicies(['login-account']);

            for (let i = 1; i <= 10; i += 1) {
                expect(await call(`10.0.0.${i}`)).toBe(true);
            }
            expect((await refused(() => call('10.0.0.99')))?.getStatus()).toBe(429);
        });

        it('different identifiers do not share a bucket, and the identifier is case and space insensitive', async () => {
            const { call, setPolicies } = makeGuard({ AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX: '2' });
            setPolicies(['login-account']);

            await call('1.1.1.1', { identifier: 'A@example.com' });
            await call('2.2.2.2', { identifier: ' a@example.com ' });
            expect((await refused(() => call('3.3.3.3', { identifier: 'a@EXAMPLE.com' })))?.getStatus()).toBe(429);
            expect(await call('1.1.1.1', { identifier: 'b@example.com' })).toBe(true);
        });

        it('a request without an identifier is not counted at all (no statement is sent)', async () => {
            const { call, setPolicies, db } = makeGuard({ AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX: '1' });
            setPolicies(['login-account']);

            for (let i = 0; i < 30; i += 1) {
                expect(await call('5.5.5.5', {})).toBe(true);
                expect(await call('6.6.6.6', null)).toBe(true);
                expect(await call('7.7.7.7', { identifier: { $ne: null } })).toBe(true);
            }
            expect(db.statements).toHaveLength(0);
            expect(db.buckets.size).toBe(0);
            // and the bucket of a real identifier is untouched by that burst
            expect(await call('5.5.5.5', { identifier: 'real@example.com' })).toBe(true);
            expect(db.buckets.size).toBe(1);
        });

        it('skips only the per-identifier policy: the others of the same route are still counted', async () => {
            const { call, setPolicies, db } = makeGuard();
            setPolicies(['login', 'login-ip', 'login-account']);

            await call('5.5.5.5', {});

            expect(db.statements).toHaveLength(2); // login (ip + "none") and login-ip, not login-account
            expect(counts(db)).toEqual([1, 1]);
        });

        it('uses the email and workEmail fields like the other policies (forgot-password)', async () => {
            const { call, setPolicies } = makeGuard({ AUTH_RATE_LIMIT_PASSWORD_FORGOT_ACCOUNT_MAX: '1' });
            setPolicies(['password-forgot-account']);

            await call('1.1.1.1', { workEmail: 'who@example.com' });
            expect((await refused(() => call('2.2.2.2', { workEmail: 'WHO@example.com' })))?.getStatus()).toBe(429);
        });

        it('the 429 answer and Retry-After are the same as for the other policies, and the log names only the policy and IP', async () => {
            const lines: string[] = [];
            const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
                lines.push(String(message));
            });
            let error: HttpException | null;
            let headers: Record<string, string>;

            try {
                const made = makeGuard({ AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX: '1' });
                made.setPolicies(['login-account']);
                headers = made.headers;
                await made.call('8.8.8.8', { identifier: 'secret.person@example.com' });
                error = await refused(() => made.call('9.9.9.9', { identifier: 'secret.person@example.com' }));
            } finally {
                warn.mockRestore();
            }

            expect(error?.getStatus()).toBe(429);
            expect(error?.getResponse()).toMatchObject({ message: 'Too many attempts. Try again later.' });
            expect(Number(headers.hasOwnProperty('Retry-After') ? headers['Retry-After'] : 0)).toBeGreaterThan(0);
            expect(lines).toEqual(['security_event=rate_limited policy=login-account ip=9.9.9.9']);
        });
    });

    describe('the existing ip and ip+identifier policies behave as before', () => {
        it('ip+identifier: the same identifier from another IP has its own bucket', async () => {
            const { call, setPolicies } = makeGuard({ AUTH_RATE_LIMIT_LOGIN_MAX: '1' });
            setPolicies(['login']);

            await call('1.1.1.1');
            expect((await refused(() => call('1.1.1.1')))?.getStatus()).toBe(429);
            expect(await call('2.2.2.2')).toBe(true);
        });

        it('ip: counts a request without identifier, per IP', async () => {
            const { call, setPolicies } = makeGuard({ AUTH_RATE_LIMIT_LOGIN_IP_MAX: '2' });
            setPolicies(['login-ip']);

            await call('1.1.1.1', {});
            await call('1.1.1.1', undefined);
            expect((await refused(() => call('1.1.1.1', {})))?.getStatus()).toBe(429);
            expect(await call('2.2.2.2', {})).toBe(true);
        });

        it('with all three login policies the per-IP and per-account limits both apply', async () => {
            const { call, setPolicies } = makeGuard({ AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX: '3', AUTH_RATE_LIMIT_LOGIN_IP_MAX: '100' });
            setPolicies(['login', 'login-ip', 'login-account']);

            for (let i = 1; i <= 3; i += 1) {
                await call(`10.0.1.${i}`);
            }
            expect((await refused(() => call('10.0.1.4')))?.getStatus()).toBe(429);
        });
    });

    it('survives a missing or odd body', async () => {
        const { call } = makeGuard();

        expect(await call('4.4.4.4', undefined)).toBe(true);
        expect(await call('4.4.4.4', { identifier: { $ne: null } })).toBe(true);
        expect(await call('4.4.4.4', 'text')).toBe(true);
    });

    it('logs only the policy name and IP, never the identifier', async () => {
        const lines: string[] = [];
        const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
            lines.push(String(message));
        });

        try {
            const { call } = makeGuard({ AUTH_RATE_LIMIT_LOGIN_MAX: '1' });
            await call('5.5.5.5', { identifier: 'secret.person@example.com' });
            await refused(() => call('5.5.5.5', { identifier: 'secret.person@example.com' }));
        } finally {
            warn.mockRestore();
        }

        expect(lines.join('\n')).toContain('security_event=rate_limited policy=login');
        expect(lines.join('\n')).not.toContain('secret.person');
    });
});
