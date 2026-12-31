# ADR-0008: Background jobs run inside the API process

- **Status:** Accepted (E11)
- **Date:** 2026-12-26 (PR #67; the cleanup job added in PR #70)
- **Related:** SRS FR-JOB-001 to FR-JOB-006; stories SYS-01, SYS-02, SYS-04, SKILL-12, XP-12, XP-17

## Context

Some work must happen on a clock: submit overdue assessments, archive departed users, recompute streaks and badges, send the Monday alert and clear old rate-limit counters. A separate worker or cron service costs money on the free plans.

## Decision

- The API schedules four jobs with `@nestjs/schedule` when it starts:
  - the assessment deadline sweep every 10 minutes (`ASSESSMENT_SWEEP_CRON`);
  - the archive of departed users at 00:05 Asia/Dhaka (`ARCHIVE_DEPARTED_CRON`);
  - the nightly streak, milestone and badge check at 00:10, which on Mondays also sends the engagement drop alert (`NIGHTLY_GROWTH_CRON`);
  - the sign-in rate-limit cleanup at 00:20 (`RATE_LIMIT_CLEANUP_CRON`).
- `SCHEDULED_JOBS=off` starts none of them. An invalid cron value falls back to the default with a warning. A run still going makes the next one skip.
- Each run logs its start, counts and errors (no personal data). Every job is idempotent.

## Alternatives considered

- **A separate worker service:** another bill and deploy.
- **An external cron calling HTTP routes:** routes that anyone could call, and one more secret to protect.

## Consequences

- Jobs run only while the instance is awake (cron-job.org keeps it awake).
- With a second API instance every job would run twice; that is safe because they are idempotent, but the second instance should set `SCHEDULED_JOBS=off`.
