# API module: `dashboard`

**Owner:** E01 · **Requirements:** SRS UI-01, UI-03 · PRD US03

PM dashboard (All Users, Skill reports, Course requests, Leave requests work cards + Needs your attention) and the personal trainee dashboard. Neither shows exam figures any more (PM: submitted, in progress, overdue; trainee: assessment count and next assessment): they read the `QuestionSet` and `Attempt` tables, which nothing wrote, and the tables were dropped (E11). The trainee's final assessments block reads `FinalAssessment` and stays.

## Routes

| Route | Role | What it answers |
|---|---|---|
| `GET /dashboard/pm` | PM | Figures over the users the signed-in PM manages |
| `GET /dashboard/me` | USER | The caller's own courses, final assessments and Progress Checks, and this month's attendance |

Both routes only read. Course progress comes from `LearningService`; day statuses come from the attendance
module's `computeDayStatuses` (imported directly, because `AttendanceModule` exports no service, so
that days are never counted a second way). Other modules' tables are read, never written
(docs/architecture.md §3.3 rule 5).

## Files

```
dashboard/
├── dashboard.module.ts           # imports IdentityModule (guards) and LearningModule (course progress)
├── dashboard.controller.ts       # the two routes
├── dashboard.actor.ts            # the caller, read from req.user
├── dashboard.service.ts          # the figures of both dashboards (reads only)
├── dashboard.attendance.ts       # day statuses of several users in one batch
├── dashboard.rules.ts            # pure rules: sectors, attendance tally, evaluation marks
├── dashboard.controller.spec.ts  # tests (Vitest)
└── dashboard.service.spec.ts     # tests (Vitest)
```

The shared response types are in `packages/contracts/src/dashboard/`.

## Rules

- Business rules live here, not in `apps/web` (SRS: NestJS owns authority).
- Check role, workspace and record access on every route.
- Talk to another module only through its exported service, never by writing
  to its tables.
- Imports between our own files end in `.js` (ESM): `import { DashboardService } from './dashboard.service.js';`
- Database models for this module: your section in `apps/api/prisma/schema/` (see its README).
