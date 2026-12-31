import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { PrismaService } from '../../prisma/prisma.service.js';

/**
 * Rate-limit policies and the counter store for the authentication routes.
 *
 * SRS SEC-06 requires throttling on login, password reset and similar routes.
 * The thresholds are NOT agreed yet (SRS OQ-09), so the numbers below are
 * PROPOSED DEFAULTS, every one overridable by environment variable, and no
 * account lockout is implemented (that is a business rule nobody has set).
 *
 * Limits are counted per client IP, per client IP plus submitted identifier,
 * and (login and forgot-password) per submitted identifier alone, in a fixed
 * window. The identifier-only kind does not use the IP at all: behind a CDN the
 * IP seen by the API is an edge address that changes between requests, so only
 * the identifier ties the attempts to one account. The counters live in the
 * database (table AuthRateLimitBucket, `AuthRateLimitStore` below):
 *   - they survive an API restart;
 *   - every API instance reads and writes the same counters, so the limit is
 *     the real limit however many instances run;
 *   - a row holds only an unsalted SHA-256 hash of the counter key, never a
 *     readable IP address, email or Trainee ID. The hash is not anonymous: IPv4
 *     addresses are few enough to try them all, so someone with database access
 *     could recover the IP of an IP-based counter (accepted by the maintainers; IP addresses
 *     are also in the Render logs);
 *   - a scheduled job deletes the rows whose window is over every night
 *     (RATE_LIMIT_CLEANUP_CRON, default 00:20 Asia/Dhaka).
 *
 * The in-memory `RateLimitStore` at the end of the file is NOT used for these
 * routes. It still serves the per-process limits of other features (the MCP
 * endpoint and the AI question requests), which are not about signing in.
 */

type RateLimitKeyKind = 'ip' | 'ip+identifier' | 'identifier';

export type RateLimitPolicy = {
    limit: number;
    windowSeconds: number;
    by: RateLimitKeyKind;
};

/** Proposed defaults. See the README for the environment variable names. */
export const DEFAULT_RATE_LIMITS = {
    login: { limit: 10, windowSeconds: 900, by: 'ip+identifier' },
    'login-ip': { limit: 50, windowSeconds: 900, by: 'ip' },
    'login-account': { limit: 10, windowSeconds: 900, by: 'identifier' },
    refresh: { limit: 60, windowSeconds: 900, by: 'ip' },
    'password-forgot': { limit: 5, windowSeconds: 3600, by: 'ip+identifier' },
    'password-forgot-ip': { limit: 20, windowSeconds: 3600, by: 'ip' },
    'password-forgot-account': { limit: 10, windowSeconds: 3600, by: 'identifier' },
    'password-reset': { limit: 10, windowSeconds: 3600, by: 'ip' },
    'account-provision': { limit: 60, windowSeconds: 3600, by: 'ip' },
    'account-password-reset': { limit: 30, windowSeconds: 3600, by: 'ip' },
} as const satisfies Record<string, RateLimitPolicy>;

export type RateLimitPolicyName = keyof typeof DEFAULT_RATE_LIMITS;

export type RateLimitProblem = { level: 'error' | 'warning'; message: string };

/** AUTH_RATE_LIMIT_PASSWORD_FORGOT_IP_MAX and ..._WINDOW_SECONDS for "password-forgot-ip". */
export function envNames(name: RateLimitPolicyName): { max: string; window: string } {
    const base = `AUTH_RATE_LIMIT_${name.toUpperCase().replace(/-/g, '_')}`;

    return { max: `${base}_MAX`, window: `${base}_WINDOW_SECONDS` };
}

// undefined = not set, null = set but invalid, number = valid.
const parsePositive = (raw: string | undefined): number | null | undefined => {
    if (raw === undefined || raw.trim() === '') {
        return undefined;
    }

    return /^\d+$/.test(raw.trim()) && Number(raw) > 0 ? Number(raw) : null;
};

/**
 * Defaults with environment overrides applied. A set-but-invalid value is an
 * error (the API refuses to start) rather than silently falling back.
 */
export function resolveRateLimits(
    read: (variable: string) => string | undefined,
): { policies: Record<RateLimitPolicyName, RateLimitPolicy>; problems: RateLimitProblem[] } {
    const problems: RateLimitProblem[] = [];
    const policies = {} as Record<RateLimitPolicyName, RateLimitPolicy>;

    for (const name of Object.keys(DEFAULT_RATE_LIMITS) as RateLimitPolicyName[]) {
        const base: RateLimitPolicy = DEFAULT_RATE_LIMITS[name];
        const names = envNames(name);
        const policy = { ...base };

        for (const [field, variable] of [
            ['limit', names.max],
            ['windowSeconds', names.window],
        ] as const) {
            const raw = read(variable);
            const parsed = parsePositive(raw);

            if (parsed === null) {
                problems.push({
                    level: 'error',
                    message: `${variable} must be a positive whole number.`,
                });
            } else if (parsed !== undefined) {
                policy[field] = parsed;
            }
        }

        policies[name] = policy;
    }

    return { policies, problems };
}

export type RateLimitResult = {
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
};

type BucketRow = { count: number; resetAt: Date | string; now: Date | string };

/**
 * Fixed-window counters of the authentication routes, kept in the database.
 *
 * `hit` is ONE SQL statement, so two instances (or two requests at the same
 * moment) can never lose a count: a new key starts a window; a key whose window
 * is over restarts it at 1; any other key gains 1 and keeps its window. The
 * window is measured with the database clock (`now()`), not with this server's
 * clock, so instances with different clocks agree. Times are cut to the
 * millisecond, the precision of the column, so Retry-After never exceeds the
 * window.
 *
 * The key is hashed here, so the table never holds a readable IP or identifier.
 * The hash is unsalted, so it hides, but does not anonymise, an IP address.
 * Database errors are NOT caught: a failing database fails the request like any
 * other database call.
 */
@Injectable()
export class AuthRateLimitStore {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
        const hashedKey = createHash('sha256').update(key).digest('hex');
        const rows = await this.prisma.$queryRaw<BucketRow[]>`
            INSERT INTO "AuthRateLimitBucket" AS bucket ("key", "count", "resetAt", "updatedAt")
            VALUES (
                ${hashedKey},
                1,
                date_trunc('milliseconds', now()) + ${windowMs}::double precision * interval '1 millisecond',
                date_trunc('milliseconds', now()) AT TIME ZONE 'UTC'
            )
            ON CONFLICT ("key") DO UPDATE SET
                "count" = CASE WHEN bucket."resetAt" <= now() THEN 1 ELSE bucket."count" + 1 END,
                "resetAt" = CASE WHEN bucket."resetAt" <= now() THEN EXCLUDED."resetAt" ELSE bucket."resetAt" END,
                "updatedAt" = EXCLUDED."updatedAt"
            RETURNING "count", "resetAt", date_trunc('milliseconds', now()) AS "now"
        `;
        const row = rows[0];

        if (!row) {
            throw new Error('The rate-limit counter statement returned no row.');
        }

        const resetAt = new Date(row.resetAt).getTime();
        const now = new Date(row.now).getTime();

        return {
            allowed: row.count <= limit,
            remaining: Math.max(0, limit - row.count),
            retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)),
        };
    }

    /** Deletes the counters whose window is over (database clock) and returns how many rows went. */
    async deleteExpired(): Promise<number> {
        return this.prisma.$executeRaw`DELETE FROM "AuthRateLimitBucket" WHERE "resetAt" < now()`;
    }
}

type Bucket = { count: number; resetAt: number };

/**
 * Fixed-window counters kept in THIS process's memory, with a hard cap on how many keys are remembered. For limits that
 * are not about signing in (the MCP endpoint, the AI question requests). They reset when the API restarts and each API
 * instance counts alone. The authentication routes use `AuthRateLimitStore` instead.
 */
export class RateLimitStore {
    private readonly buckets = new Map<string, Bucket>();

    constructor(private readonly maxKeys = 10_000) { }

    hit(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
        let bucket = this.buckets.get(key);

        if (!bucket || bucket.resetAt <= now) {
            this.makeRoom(now);
            bucket = { count: 0, resetAt: now + windowMs };
            this.buckets.set(key, bucket);
        }

        bucket.count += 1;

        const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

        return {
            allowed: bucket.count <= limit,
            remaining: Math.max(0, limit - bucket.count),
            retryAfterSeconds,
        };
    }

    // Keeps memory bounded. Expired buckets go first; if the store is still
    // full the oldest bucket is dropped (a flood of unique keys can therefore
    // evict real counters).
    private makeRoom(now: number): void {
        if (this.buckets.size < this.maxKeys) {
            return;
        }

        for (const [key, bucket] of this.buckets) {
            if (bucket.resetAt <= now) {
                this.buckets.delete(key);
            }
        }

        while (this.buckets.size >= this.maxKeys) {
            const oldest = this.buckets.keys().next();

            if (oldest.done) {
                break;
            }

            this.buckets.delete(oldest.value);
        }
    }
}
