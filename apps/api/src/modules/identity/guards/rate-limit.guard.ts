import {
    CanActivate,
    ExecutionContext,
    HttpException,
    HttpStatus,
    Inject,
    Injectable,
    Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';

import { createHash } from 'node:crypto';

import { RATE_LIMIT_KEY } from '../decorators/rate-limit.decorator.js';
import {
    AuthRateLimitStore,
    resolveRateLimits,
    type RateLimitPolicy,
    type RateLimitPolicyName,
} from '../rate-limit.js';

const hashShort = (value: string) =>
    createHash('sha256').update(value).digest('hex').slice(0, 16);

/**
 * Counts requests per client IP, per IP and submitted identifier, and per
 * submitted identifier alone (login and forgot-password) and answers 429 with a Retry-After header when a limit is
 * exceeded. Runs BEFORE validation, so it reads the raw body defensively.
 *
 * The counters are in the database (`AuthRateLimitStore`, table AuthRateLimitBucket), one atomic statement per counted
 * policy: they survive an API restart and are shared by every API instance. A database error is not caught here, so a
 * failing database fails the request like any other database call.
 *
 * The client IP is `request.ip`. Behind a reverse proxy Express only reports
 * the real client when "trust proxy" is configured (main.ts, owned by E11); the
 * X-Forwarded-For header is never read here because a client can forge it.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
    private readonly logger = new Logger('Security');
    private policies?: Record<RateLimitPolicyName, RateLimitPolicy>;

    constructor(
        @Inject(Reflector) private readonly reflector: Reflector,
        @Inject(ConfigService) private readonly config: ConfigService,
        @Inject(AuthRateLimitStore) private readonly store: AuthRateLimitStore,
    ) { }

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const names = this.reflector.getAllAndOverride<RateLimitPolicyName[]>(
            RATE_LIMIT_KEY,
            [context.getHandler(), context.getClass()],
        );

        if (!names || names.length === 0) {
            return true;
        }

        const http = context.switchToHttp();
        const request = http.getRequest();
        const policies = this.resolvePolicies();
        const ip = String(request.ip ?? request.socket?.remoteAddress ?? 'unknown');
        const identifier = this.identifierOf(request.body);

        // Every listed policy is counted; the statements are sent at the same time, not one after another.
        // The first one in the list that is over its limit decides the answer.
        const counted = await Promise.all(
            names.flatMap((name) => {
                const policy = policies[name];

                // Per-identifier policies ignore the IP. Without an identifier there
                // is no account to protect, so they do not count (otherwise an
                // anonymous burst would fill one shared bucket for everybody).
                if (policy.by === 'identifier' && identifier === 'none') {
                    return [];
                }

                const key =
                    policy.by === 'identifier'
                        ? `${name}|${identifier}`
                        : policy.by === 'ip+identifier'
                            ? `${name}|${ip}|${identifier}`
                            : `${name}|${ip}`;

                return [
                    this.store
                        .hit(key, policy.limit, policy.windowSeconds * 1000)
                        .then((result) => ({ name, result })),
                ];
            }),
        );
        const first = counted.find(({ result }) => !result.allowed);
        const blockedBy = first
            ? { name: first.name, retryAfterSeconds: first.result.retryAfterSeconds }
            : null;

        if (!blockedBy) {
            return true;
        }

        // Never log the identifier or any credential, only which limit fired.
        this.logger.warn(`security_event=rate_limited policy=${blockedBy.name} ip=${ip}`);
        http.getResponse()?.setHeader?.('Retry-After', String(blockedBy.retryAfterSeconds));

        throw new HttpException(
            {
                statusCode: HttpStatus.TOO_MANY_REQUESTS,
                error: 'Too Many Requests',
                message: 'Too many attempts. Try again later.',
                retryAfterSeconds: blockedBy.retryAfterSeconds,
            },
            HttpStatus.TOO_MANY_REQUESTS,
        );
    }

    private resolvePolicies() {
        this.policies ??= resolveRateLimits((variable) =>
            this.config.get<string>(variable),
        ).policies;

        return this.policies;
    }

    // The email / Trainee ID the client submitted, lower-cased and hashed so
    // the counter key never holds a readable identifier.
    private identifierOf(body: unknown): string {
        const record = (body ?? {}) as Record<string, unknown>;
        const raw = record.identifier ?? record.email ?? record.workEmail;

        return typeof raw === 'string' ? hashShort(raw.trim().toLowerCase()) : 'none';
    }
}
