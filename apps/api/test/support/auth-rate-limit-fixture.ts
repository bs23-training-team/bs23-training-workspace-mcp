/**
 * Shared by the e2e specs that call the rate-limited auth routes against REAL PostgreSQL.
 *
 * The sign-in counters are rows of the database (AuthRateLimitBucket), so they outlive a spec and are shared by every spec file that
 * runs at the same time against the same database. Two rules keep them from making a spec flaky:
 *  - each spec file sends its requests from its OWN client address (`uniqueClientIp`, read through the app's own `trustProxy`
 *    option and an X-Forwarded-For header), so the counters of two files never meet;
 *  - each spec deletes ITS OWN counters (`clearAuthRateLimits`) before every test, so a run does not inherit the count of the
 *    run before it. It never deletes the rows of another file, which may be counting at that very moment.
 *
 * Test-only code: nothing under src/ imports it.
 */
import { createHash, randomInt } from 'node:crypto';

import { DEFAULT_RATE_LIMITS } from '../../src/modules/identity/rate-limit.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** An IPv4 address in 10.0.0.0/8 that no other spec file is likely to use. */
export const uniqueClientIp = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

/**
 * The primary keys of the rows the guard writes for one client address and the given identifiers (Trainee IDs or emails, as
 * submitted), for every policy. The key is the SHA-256 hex of `policy|ip|identifier`, where the identifier is lower-cased,
 * trimmed, hashed with SHA-256 and cut to 16 characters ('none' when the body has no identifier).
 */
export function counterKeys(ip: string, identifiers: string[] = []): string[] {
    const hashes = ['none', ...identifiers.map((identifier) => sha256(identifier.trim().toLowerCase()).slice(0, 16))];
    const keys: string[] = [];

    for (const [name, policy] of Object.entries(DEFAULT_RATE_LIMITS)) {
        for (const hash of hashes) {
            if (policy.by === 'identifier') {
                keys.push(sha256(`${name}|${hash}`));
            } else if (policy.by === 'ip+identifier') {
                keys.push(sha256(`${name}|${ip}|${hash}`));
            }
        }

        if (policy.by === 'ip') {
            keys.push(sha256(`${name}|${ip}`));
        }
    }

    return keys;
}

/** Deletes the counters of one client address and the given identifiers, and nothing else. */
export async function clearAuthRateLimits(prisma: PrismaService, ip: string, identifiers: string[] = []): Promise<void> {
    await prisma.authRateLimitBucket.deleteMany({ where: { key: { in: counterKeys(ip, identifiers) } } });
}
