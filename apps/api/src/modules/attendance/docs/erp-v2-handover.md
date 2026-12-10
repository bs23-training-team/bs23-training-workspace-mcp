# ERP attendance: handover for the v2 developer

Written for: the developer who connects the real Brain Station 23 ERP API in version 2.

The ERP API was not available in v1. Attendance runs on dummy data. One place is left empty for the real API. You fill only that place. The web needs no change (see item 10).

## 1. What is finished and what is empty

Finished:
- The ERP client slot: `ErpClient` interface, a token, and a module that picks the client by `ERP_PROVIDER`.
- `DummyErpClient`: sample data. It refuses to start when `NODE_ENV=production`.
- `ErpSyncService`: asks the client for data and stores it. It writes `Attendance` and `PublicHoliday` rows and a `SyncRun`.
- The dev bootstrap: maps demo users to `DUMMY-001` to `DUMMY-004` and runs one sync. Dev only.
- `calc/day-status.ts`: the one calculation of day status and tile numbers.
- `GET /attendance/erp`: read only. PM and trainee. Scope is checked on the server.
- The web screens (trainee and PM), connected to these routes (`apps/web/src/features/attendance/`).

Empty (yours):
- `erp/http-erp.client.ts` (`HttpErpClient`). It throws `NotImplementedException`.

## 2. The file to implement

`apps/api/src/modules/attendance/erp/http-erp.client.ts`

Keep `mode = 'LIVE'`. Implement `fetchAttendance(range)` and `fetchHolidays(range)`. Return our own shapes (item 3). Do not change `calc/`, the sync, or the controller for this.

## 3. The internal contract and the mapping table

Our shape (`erp/erp.client.ts`). It is our own contract. It is not the ERP's payload.

```ts
interface ErpAttendanceRecord {
  employeeId: string;          // ERP employee ID. Matched to IdentityMapping (kind ERP)
  date: string;                // 'YYYY-MM-DD', Dhaka day
  entryTime: string | null;    // 'HH:mm:ss' Dhaka clock time. null = unknown
  exitTime: string | null;     // null = unknown. Never zero hours
  hours: number | null;        // only if the source gives it. Never calculate it
  isOfficeTrip: boolean;
  lateMinutes?: number | null; // only if the source gives it. The API returns the stored value (0 when none)
}
interface ErpHoliday { date: string; name: string }
```

Mapping table. Fill it in when you have the real payload. We did not invent ERP field names.

| ERP field | Our field | Rule | Notes |
|---|---|---|---|
|  | `employeeId` |  |  |
|  | `date` |  | Must be the Dhaka day |
|  | `entryTime` |  | Dhaka clock time, `HH:mm:ss`. `null` if missing |
|  | `exitTime` |  | `null` if missing. Never `00:00:00` |
|  | `hours` |  | `null` if the ERP does not send it |
|  | `isOfficeTrip` |  |  |
|  | `lateMinutes` |  | Optional. The web shows "Late N min" from it. `0` if the ERP does not send it |
|  | holiday `date` |  |  |
|  | holiday `name` |  |  |

## 4. Environment values

Names are suggestions. Add them to `.env.example` and to the real environment. No secrets in the repository.

| Name | Meaning |
|---|---|
| `ERP_PROVIDER=http` | Use `HttpErpClient`. Without it the default is `dummy`, except in production where it is `http` (`erp/erp.module.ts`). `ERP_PROVIDER=dummy` in production fails on purpose |
| `ERP_BASE_URL` | Base URL of the ERP API |
| (auth value) | Whatever the real API needs. Read it from the environment only |

Other values that exist already (all optional, defaults in code): `ERP_DUMMY_MODE` (`normal`, `fail`, `empty`, `slow`), `ATTENDANCE_DUMMY_BOOT` (default `true`, dev only), `ERP_SYNC_CRON` (not built yet, see item 8).

In production, `ERP_PROVIDER` must be `http`. With `dummy` the API refuses to start.

## 5. Rules for the real client

- Read only calls. Never write to the ERP.
- Set a timeout on every call.
- A small retry for reads only (for example two retries with a short wait).
- No personal data in logs. Do not log employee IDs, names or full payloads.
- Any error must throw. The sync marks the run `FAILED` and keeps the old rows. Do not return an empty list on error: an empty list looks like "no data" and could turn into Absent.
- Return `null` for unknown times and hours. Never `0`.
- Return Dhaka dates and Dhaka clock times.

## 6. Cleanup before the first live sync

Dummy rows have `source = ERP`, so they look like real rows.

Best: use a separate development database for dummy data. Then there is nothing to clean.

If you use the same database, delete the dummy data first. Run this on a development database only. Never on production. Run the `SELECT` counts first. The block ends with `ROLLBACK` on purpose: nothing is deleted until you read the counts and change `ROLLBACK` to `COMMIT`.

```sql
BEGIN;

-- 0. Counts first (read them before you change ROLLBACK to COMMIT)
SELECT count(*) AS dummy_attendance FROM "Attendance"
WHERE source = 'ERP' AND "userId" IN (
  SELECT "userId" FROM "IdentityMapping" WHERE kind = 'ERP' AND "externalId" LIKE 'DUMMY-%');
SELECT count(*) AS dummy_holidays FROM "PublicHoliday" WHERE name LIKE 'Sample holiday:%';
SELECT count(*) AS dummy_mappings FROM "IdentityMapping" WHERE kind = 'ERP' AND "externalId" LIKE 'DUMMY-%';

-- 1. Dummy attendance rows (ERP source only; PM_ENTERED rows are kept)
DELETE FROM "Attendance"
WHERE source = 'ERP'
  AND "userId" IN (
    SELECT "userId" FROM "IdentityMapping"
    WHERE kind = 'ERP' AND "externalId" LIKE 'DUMMY-%'
  );

-- 2. Dummy holidays
DELETE FROM "PublicHoliday" WHERE name LIKE 'Sample holiday:%';

-- 3. Dummy identity mappings (do this last)
DELETE FROM "IdentityMapping" WHERE kind = 'ERP' AND "externalId" LIKE 'DUMMY-%';

ROLLBACK; -- change to COMMIT only after you read the counts above
```

Also: the `SyncRun` rows from dummy runs stay. The next real `SUCCEEDED` run replaces them in the coverage rule, because only the latest one is read. Set `ATTENDANCE_DUMMY_BOOT=false` so the bootstrap does not run again. After the cleanup, a real mapping (`IdentityMapping`, kind `ERP`, real employee ID) is needed for every user.

## 7. Absent warning

Absent is not stored. It is worked out when the page is read: a working day with no record and no approved leave, inside the training period, and covered by a successful sync.

A gap in the real ERP data would show as Absent. Be careful:
- The "covered" part uses this rule (`calc/day-status.ts`, `syncCoverage`): from the first day of the previous month (counted from the last successful run) up to the day before that run. It is a guess, because `SyncRun` stores no date window.
- Ask the team (E11 owns migrations) to add `rangeFrom` and `rangeTo` (nullable `@db.Date`) to `SyncRun`: the first and last day the run asked the source for. Then `syncCoverage()` in `calc/day-status.ts` reads the window of the latest `SUCCEEDED` run and the guess can be removed.
- Check that your real sync really covers the window above. If it covers less, change the rule or the window.
- A user with no ERP `IdentityMapping` never shows Absent (shows "Not synced yet"). Map every user.

## 8. Open items

- **WFH rule:** built from `User.attendanceMode` (see item 11). Check that it is the right source.
- **`lateMinutes`:** who sets it? Today the sync stores the source value, or `0` when the source gives none. `0` is only the column default. The API returns the stored value in `days[].lateMinutes`, and the web shows "Late N min" from it. A late day is still Present.
- **Time zone of times:** we store the Dhaka clock time in the `@db.Time(0)` columns (the time is in the UTC fields of a 1970 date). Confirm that the real ERP sends Dhaka local time.
- **`IntegrationKey`:** the `ERP` value exists. Confirm it is the right one for the real integration.
- **Nightly sync time:** not decided. The cron is not built, because `@nestjs/schedule` is not installed. Adding it changes `package.json` and needs the team's agreement. Use time zone `Asia/Dhaka` and keep it off by default (`ERP_SYNC_CRON`).
- **Concurrency:** the sync refuses to start when a run is `RUNNING`. A run that crashes can stay `RUNNING` forever. Decide how to expire it.
- **Public sync trigger:** there is none (on purpose). Decide if one is needed and who may call it.
- **Dashboard:** it does not use this calculation yet. If it shows attendance numbers, it must call `computeDayStatuses` too. No other place may count Present, WFH or Absent.

## 9. How to test

1. Contract tests with recorded sample responses. Save a few real responses (with personal data removed). Test that `HttpErpClient` maps them to `ErpAttendanceRecord` and `ErpHoliday`. Include a missing exit, an office trip, a missing entry and a holiday.
2. Error tests: timeout, 500, bad JSON. Each must throw, and the run must end `FAILED`.
3. Run the sync once against a development database. Look at the `SyncRun` row and the stored rows.
4. Check `GET /attendance/erp` with `sourceMode: "LIVE"`:
   - The web badge is green `connected` only when the last sync succeeded.
   - `days[].lateMinutes` is the stored value (`null` on a day without a record).
   - A trainee cannot read another trainee. A PM cannot read a user of another workspace.
5. Run the checklist of the guide (Phase 6) again with live data.

Existing tests to keep green: `pnpm test` (unit) and, for the attendance specs that use the fake database, `pnpm --filter api exec vitest run --config vitest.config.e2e.ts src/modules/attendance`.

## 10. The web is already connected

The web screens call these routes through the shared client (`apps/web/src/lib/api-client.ts`) with the types from `@bs23/contracts` (`packages/contracts/src/attendance`). Nothing in the web changes when the real ERP replaces the dummy client: the response shape is the same and `sourceMode` becomes `LIVE`. `day-rule.ts` and the office and meeting tables in `features/attendance` remain because the dashboard (E01) and the user profile (E02) still use them; remove them when those screens read the API.

## 11. WFH

WFH is built. A working day inside the training period with no record and no approved leave is `WFH` when `User.attendanceMode = ONLINE` (row 7 of the status table, `calc/day-status.ts`). It needs no ERP sync. `summary.wfh` is a number (0 for office users).

Open points:
- `User.attendanceMode` has one value now, not a history. A user who changed mode will have all past days judged by the current mode.
- Today without a record: an online user is `WFH`, an office user is `IN_PROGRESS`. Approved leave wins for both.
- Weekend is Friday and Saturday in the API and in the web (`isWeekend` in `apps/web/src/lib/utils.ts`, PRD FR-ATT-08), the same as the sprint and growth-core modules. Sunday is a working day. See `web-alignment.md`, section 4.
