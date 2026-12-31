# ADR-0006: The pilot runs on Render, Vercel and Neon free plans

- **Status:** Accepted (E11)
- **Date:** Recorded 2026-12-28
- **Related:** SRS 5.1, NFR-AVL-001, NFR-REL-002; [ADR-0007](0007-database-change-rules.md)

## Context

The pilot holds demo data only and has no hosting budget.

## Decision

- The API runs on one Render free instance (`bs23-mcp-pilot-api.onrender.com`). cron-job.org calls `/health/live` so the instance stays awake; the Render build applies the Prisma migrations.
- The web app runs on Vercel (`bs23-mcp-pilot-web.vercel.app`) and reaches the API through a same-origin `/api/*` rewrite.
- PostgreSQL runs on Neon's free plan (project `bs23-mcp-pilot`, branch `production`), which keeps 6 hours of history and one snapshot.

## Alternatives considered

- **Paid instances:** no budget for a demo-data pilot.
- **One server running everything:** more setup and no free managed database backups.

## Consequences

- A sleeping or restarting instance can delay a request by 50 seconds or more; the web shows a "waking up" message.
- Only one API instance runs, which some other choices rely on ([ADR-0008](0008-background-jobs-inside-the-api.md), [ADR-0009](0009-sign-in-rate-limits-in-the-database.md)).
- Real personal data needs the entry criteria of the PRD (section 12) first, including error tracking and a tested restore.

## Update (2026-12-31)

The Context above, "demo data only", was true when this was recorded. It is not true any more: E11 stated on 2026-12-29 that the hosted pilot holds real staff data, and it has held real staff data since December 2026. The decision (free plans) is unchanged, and so is the rule in the last Consequence that real personal data needs the entry criteria of the PRD (section 12). Those criteria were not all met before the data arrived. Status on 2026-12-31:

- Privacy notice reviewed by Brain Station 23 and consent decided: requested, pending.
- The pilot's own Brevo key: pending.
- Error tracking: Sentry error reports added (on when `SENTRY_DSN` is set on Render).
- A tested database restore: pending. The procedure, and the line "last restore test: not done yet", are in [docs/operations.md](../operations.md).
- Reset and account mails reach Microsoft 365 inboxes: pending.

With real data on a free Neon plan (6 hours of history, one snapshot), the snapshot before each migration ([ADR-0007](0007-database-change-rules.md)) is the main protection.
