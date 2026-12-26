# API module: `reports`

**Owner:** E08 · **Requirements:** SRS REPORT-01–05 (FR-RPT-003 to FR-RPT-006), PDF-01 · PRD US25–US28

Weekly / Bi-weekly / Monthly / Full-period evaluation reports across 7 areas (`Skill analysis result`, `Courses result`, `Proctoring result`, `Attendance`, `Gamification`, `Sprint`, `LND feedback`), report-copy versions, publishing with trainee draft isolation, and what the trainee sees: the live report at `GET /me/reports/live`, and the versions a PM published at `GET /me/reports/published` (newest first) and `GET /me/reports/published/:versionId` (read only, with sections and PM notes but not the version note; 404 for a draft or for another trainee's version). Publishing a version sends the trainee one "Report published" notice in the same transaction (link `/trainee/reports?version=<id>`). There is no PDF route and no stored file: Make PDF and Print open the browser's print dialog (the `POST .../pdf` route and the `ReportFile` table were removed, E11). Reports are not emailed (the only mail the API sends is the identity module's account and password-reset mail).

## Layout

```
reports/
├── reports.module.ts           # ReportsModule: registered in src/app.module.ts
├── reports.controller.ts       # ReportsController (/pm/reports) & MyReportsController (/me/reports/live, /me/reports/published)
├── reports.service.ts          # Report lifecycle, versioning, publishing (and its notice), the trainee's published versions
├── reports.repository.ts       # Scoped Prisma persistence (Report, ReportVersion)
├── reports.aggregator.ts       # Read-only cross-module aggregation & VisualSummary (uses E03 marksObtained/totalMarks; no course quiz tables)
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
- Database models for this module (`Report`, `ReportVersion`): E08 section in `apps/api/prisma/schema/schema.prisma`.
