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
