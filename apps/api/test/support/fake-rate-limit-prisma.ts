/**
 * A stand-in for the two raw statements of AuthRateLimitStore (src/modules/identity/rate-limit.ts), for the specs that
 * run without PostgreSQL. It is NOT production code: nothing under src/ imports it.
 *
 * It follows the rules of the SQL: a new key starts a window of `windowMs`; a key whose window is over restarts at 1; any other
 * key gains 1 and keeps its window; the delete removes the rows whose window ended before now. The clock plays the database
 * clock. The statements themselves are proved against real PostgreSQL by test/auth-rate-limit-db.e2e-spec.ts.
 */
import type { PrismaService } from '../../src/prisma/prisma.service.js';

export class FakeRateLimitPrisma {
    /** The table: hashed key -> counter. */
    readonly buckets = new Map<string, { count: number; resetAt: number }>();
    /** Every statement the store sent: the SQL text (with `?` where a value is bound) and the bound values. */
    readonly statements: { sql: string; values: unknown[] }[] = [];
    /** Set it to make the next statements fail like a database that is down. */
    failWith?: Error;

    constructor(private readonly clock: () => number = () => Date.now()) { }

    /** The object to hand to `new AuthRateLimitStore(...)`. */
    asPrisma(): PrismaService {
        return this as unknown as PrismaService;
    }

    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<{ count: number; resetAt: Date; now: Date }[]> {
        const sql = this.record(strings, values);

        if (!sql.includes('INSERT INTO "AuthRateLimitBucket"') || !sql.includes('ON CONFLICT ("key") DO UPDATE')) {
            throw new Error(`FakeRateLimitPrisma does not understand this statement: ${sql}`);
        }

        const [key, windowMs] = values as [string, number];
        const now = this.clock();
        const bucket = this.buckets.get(key);

        if (!bucket || bucket.resetAt <= now) {
            this.buckets.set(key, { count: 1, resetAt: now + windowMs });
        } else {
            bucket.count += 1;
        }

        const stored = this.buckets.get(key)!;

        return [{ count: stored.count, resetAt: new Date(stored.resetAt), now: new Date(now) }];
    }

    async $executeRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<number> {
        const sql = this.record(strings, values);

        if (!sql.includes('DELETE FROM "AuthRateLimitBucket"') || !sql.includes('"resetAt" < now()')) {
            throw new Error(`FakeRateLimitPrisma does not understand this statement: ${sql}`);
        }

        const now = this.clock();
        let deleted = 0;

        for (const [key, bucket] of this.buckets) {
            if (bucket.resetAt < now) {
                this.buckets.delete(key);
                deleted += 1;
            }
        }

        return deleted;
    }

    private record(strings: TemplateStringsArray, values: unknown[]): string {
        if (this.failWith) {
            throw this.failWith;
        }

        const sql = strings.join('?');
        this.statements.push({ sql, values });

        return sql;
    }
}
