import { randomBytes } from 'node:crypto';

/**
 * TEST ONLY. The learning specs boot the IdentityModule, which refuses to start without two
 * different JWT secrets of at least 32 characters each (see `identity/jwt-config.ts`). CI sets
 * those variables only for the e2e job, so a unit-test job has to supply them itself.
 *
 * The values are random throwaways generated for this process: they are never printed, never
 * stored in the repo, and never a real credential. A value that is already set is left alone, so
 * a developer or CI that provides its own keeps it.
 */
export function ensureLearningTestJwtSecrets(): void {
    process.env['JWT_ACCESS_SECRET'] ??= randomBytes(32).toString('hex');
    process.env['JWT_REFRESH_SECRET'] ??= randomBytes(32).toString('hex');
}
