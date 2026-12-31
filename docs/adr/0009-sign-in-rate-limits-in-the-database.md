# ADR-0009: Sign-in rate-limit counters live in the database; there is no account lockout

- **Status:** Accepted (E11)
- **Date:** 2026-12-28 (PR #70)
- **Related:** SRS FR-AUTH-004, FR-AUTH-008, FR-JOB-006; stories AUTH-13, SYS-04; per-account limits since PR #52

## Context

The counters for login, refresh, password reset and account creation were kept in API memory, so a restart or deploy cleared them and each instance counted alone.

## Decision

- The counters live in the `AuthRateLimitBucket` table. Each hit is one atomic `INSERT … ON CONFLICT` statement that uses the database clock.
- The row key is an unsalted SHA-256 hash of `policy|ip|identifier`. It holds no readable IP or email, but it is **not anonymous**: an IPv4 address can be found by trying all of them. E11 accepted this; IP addresses are also in the Render logs. The privacy page says so.
- Limits and responses did not change (for example 10 login attempts per account and 50 per IP in 15 minutes, then 429 with Retry-After).
- There is **no account lockout**: the 15-minute per-account throttle is enough for the pilot.
- A nightly job at 00:20 deletes the expired rows.
- The MCP endpoint and AI question limits stay in memory: they are not about signing in and a restart does no harm there.

## Alternatives considered

- **Redis:** fast, but another service to run (the local Docker Compose started one; no code used it). Update 2026-12-31: the Redis container was removed from the local Docker Compose.
- **HMAC with a server secret instead of a plain hash:** truly hides the IP, but E11 chose to keep the plain hash.
- **Lock the account after repeated failures:** stronger, but anyone could lock another person out.

## Consequences

- Counters survive restarts and are shared by every instance.
- Each sign-in route now writes to the database; if the database is down these routes fail (as login would anyway).
