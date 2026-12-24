# API module: `reports`

**Owner:** E08 · **Requirements:** SRS REPORT-01–05, PDF-01 · PRD US25–US28

Weekly / Bi-weekly / Monthly / Full-period evaluation reports across 7 areas (`Skill analysis result`, `Courses result`, `Proctoring result`, `Attendance`, `Gamification`, `Sprint`, `LND feedback`), report-copy versions, publishing with trainee draft isolation (a trainee reads only the live report at `GET /me/reports/live`, never a stored version), and PDF export metadata. Reports are not emailed (the only mail the API sends is the identity module's account and password-reset mail).

## Layout

```
reports/
├── reports.module.ts           # ReportsModule: registered in src/app.module.ts
├── reports.controller.ts       # ReportsController (/pm/reports) & MyReportsController (/me/reports/live)
├── reports.service.ts          # Report lifecycle, versioning, publishing, PDF records
├── reports.repository.ts       # Scoped Prisma persistence (Report, ReportVersion, ReportFile)
├── reports.aggregator.ts       # Read-only cross-module aggregation & VisualSummary (uses E03 marksObtained/totalMarks)
├── reports.validation.ts       # Period evaluation, section validation, version numbering, jsonb-safe equality
├── reports.actor.ts            # PM / USER actor guards from req.user
├── reports.actor.spec.ts       # Actor & JwtAuthGuard/RolesGuard tests
├── reports.aggregator.spec.ts  # Aggregation, marksObtained=0, grading pending & legacy fallback tests
├── reports.service.spec.ts     # Service unit tests
└── reports.validation.spec.ts  # Validation & jsonb equality tests
```

PostgreSQL end-to-end coverage lives in `apps/api/test/reports.e2e-spec.ts`.

## Rules

- Business rules live here, not in `apps/web` (SRS: NestJS owns authority).
- Check role (`PM` / `USER`), workspace, and workspace scope (every PM works on every user and report of their own workspace) on every route.
- Read other modules' tables read-only in `ReportsAggregator`; never write to another module's tables.
- Imports between our own files end in `.js` (ESM): `import { ReportsService } from './reports.service.js';`
- Database models for this module (`Report`, `ReportVersion`, `ReportFile`): E08 section in `apps/api/prisma/schema/schema.prisma`.
