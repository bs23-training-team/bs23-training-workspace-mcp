# API module: `attendance`

**Owner:** E07 · **Requirements:** SRS ATT-01–03, LEAVE-01 · PRD US22–US24

ERP and Teams attendance adapters and sync, identity mapping, leave requests and decisions (a request tells every PM, a decision tells the trainee, in the same transaction), approved-leave events.

## Suggested layout

```
attendance/
├── attendance.module.ts          # AttendanceModule: already registered in src/app.module.ts
├── attendance.controller.ts      # HTTP routes (thin: validate input, call the service)
├── attendance.service.ts         # business rules (uses PrismaService)
├── dto/                      # request/response classes; shared shapes go to packages/contracts
└── attendance.service.spec.ts    # tests (Vitest)
```

## Rules

- Business rules live here, not in `apps/web` (SRS: NestJS owns authority).
- Check role, workspace and record access on every route.
- Talk to another module only through its exported service or an outbox event, never by writing
  to its tables.
- Imports between our own files end in `.js` (ESM): `import { AttendanceService } from './attendance.service.js';`
- Database models for this module: your section in `apps/api/prisma/schema/` (see its README).

## The day rule (FR-ATT-08)

One pure function decides the status of every day: `calc/day-status.ts` (`computeDayStatuses`). It has no clock and no database;
the golden cases in `docs/day-status-golden-cases.json` and the tests in `calc/day-status.spec.ts` define it. The first step that matches wins.
Absent is worked out and never stored. The web shows what the API returns; it does not repeat these rules.

| # | Day | Status | Note |
|---|---|---|---|
| 1 | weekend: **Friday and Saturday** (`WEEKEND_DAYS = [5, 6]`) | `WEEKEND` | Sunday is a working day. Same days as the web `isWeekend` and the sprint and growth-core `org-time.ts` |
| 2 | public holiday | `HOLIDAY` | from `PublicHoliday` |
| 3 | before the onboard date or after the departure date | `OUT_OF_PERIOD` | not counted |
| 4 | an attendance row exists | `MANUAL` (PM-entered), `OFFICE_TRIP`, `ENTRY_UNKNOWN` (no entry time), otherwise `PRESENT` | rows on a weekend or holiday are ignored; late minutes are returned as stored |
| 5 | approved leave covers the day | `LEAVE` | only `APPROVED` counts; wins for every user, today included |
| 6 | today, no row, office user | `IN_PROGRESS` | the day has not ended |
| 7 | no row, ONLINE user | `WFH` | needs no ERP sync |
| 8 | no ERP mapping, or the day is outside the sync coverage | `NOT_SYNCED` | never Absent; not counted |
| 9 | otherwise | `ABSENT` | a working day with no record and no approved leave, with ERP data in |

Future days are never returned.

**Sync coverage.** `SyncRun` stores no date window, so the dates the latest successful sync covers are taken as: from the first day of the previous month
up to the day before the Dhaka date the sync finished. This stand-in comes from the EP07 module guide (section 4.3) and was accepted by the module owner (E07).
The web rule says "the sync finished after the day ended"; the API rule is the one that counts. When the real ERP API reports its date range, replace `syncCoverage`.

**Statuses the web mock did not have.** `MANUAL`, `OFFICE_TRIP` and `ENTRY_UNKNOWN` are shown by the web ERP table (`features/attendance/components/erp-attendance-table.tsx`, added in the web PRs) as a "Working Day" row with a remark:
"Manual (PM-entered)", "Office trip", "Sign-in unknown". `IN_PROGRESS` and `NOT_SYNCED` show a remark and are not counted as Absent.

