# The web attendance screens and the API

Written for: the developer who maintains the attendance screens or connects the real ERP and Teams data.

The attendance screens in `apps/web/src/features/attendance/` run on this API through the shared client (`apps/web/src/lib/api-client.ts`) and the types in `packages/contracts/src/attendance`. The API decides everything (scope, rules, day status); the web shows what it returns and keeps only light input checks. **No business rule in apps/web.**

## 1. Which screen calls what

| Screen | Calls |
|---|---|
| Trainee `/trainee/erp`, Leave request | `POST /leave`, `GET /leave/mine` |
| Trainee, ERP attendance | `GET /attendance/erp` (no `traineeId`) |
| Trainee, Reconciliation request | `POST /reconciliation`, `GET /reconciliation/mine` |
| PM `/pm/attendance`, user pickers | `GET /directory/users` (every user of the workspace; `managedByYou` is always true) |
| PM, ERP attendance | `GET /attendance/erp?traineeId=` |
| PM, "Add PM-entered record" | `POST /attendance/manual` |
| PM, Teams meetings | `GET /attendance/meetings?from=&to=` (`traineeId` optional: without it, all of the PM's users; default range: the previous 30 days up to today) |
| PM, Leave requests | `GET /leave`, `PATCH /leave/:id/decision` |
| PM, Reconciliation | `GET /reconciliation`, `PATCH /reconciliation/:id/resolve` |

Still on the old browser mock, by other owners: the user profile attendance tables (E02) and the dashboard numbers (E01), through `day-rule.ts` and `components/attendance.tsx`. They stay until those owners connect their screens. Notifications are not sent.

Facts about the screens: the ERP and Teams routes read one user at a time; the ERP tab shows the first managed user until the PM picks another. A missing exit time shows "Unknown", never `00:00`. The month filter never asks for future days. The Teams tab shows the PM's own note text; a trainee gets a fixed label (see `teams-from-blockers.md`).

## 2. The ERP tab: response and what the screen shows

`GET /attendance/erp` returns:

```
{ sourceMode: 'SAMPLE' | 'LIVE',
  trainee: { userId, name },
  sync: { lastRunStatus, lastSucceededAt },
  days: DayResult[],
  summary: DaySummary }
```

`DayResult`: `date, kind, status, lateMinutes, entryTime, exitTime, workHours, workStatus, isOfficeTrip, source, holidayName`. `lateMinutes` is the stored value (0 when the source gave none); `null` for a day without a record.

| Table / tile in the web | From the API |
|---|---|
| Employee, Employee ID | `trainee.name`, `trainee.userId` |
| Date | `days[].date` (the web shows `dd/mm/yyyy`) |
| Sign-in / Sign-out | `entryTime` / `exitTime` (`HH:mm:ss`; shown as `HH:mm`) |
| Work hours | `workHours` is a decimal number or `null`. **show "Unknown"/empty for `null`, never `00:00`** |
| Working day status | `kind` (`WEEKEND`, `HOLIDAY` = "Holiday"; `WORKING` = "Working Day") and `status` (`LEAVE` = "Leave") |
| Remarks: `Late N min` | `lateMinutes > 0` |
| Remarks: `Manual (PM-entered)` | `status === 'MANUAL'` (`source === 'PM_ENTERED'`) |
| Remarks: `Sign-out unknown` | `workStatus === 'CHECKOUT_UNKNOWN'` |
| Remarks: `Work from home` | `status === 'WFH'` |
| Remarks: `Absent` | `status === 'ABSENT'` |
| Remarks: `Not synced yet` | `status === 'NOT_SYNCED'` |
| Holiday name | `holidayName` (the API has it) |
| Tiles | `summary` (section 3). **Do not count rows in the screen** |

Statuses the screen must handle: `WEEKEND, HOLIDAY, OUT_OF_PERIOD, MANUAL, OFFICE_TRIP, PRESENT, ENTRY_UNKNOWN, IN_PROGRESS, LEAVE, WFH, NOT_SYNCED, ABSENT`. `OUT_OF_PERIOD` days are returned (the old mock hid them): the table skips them.

## 3. Tiles

| Web tile | API field | Note |
|---|---|---|
| Total days | `summary.totalDays` | includes out-of-period days |
| Weekend & holidays | `weekendAndHolidayDays` | |
| Working days | `workingDays` | |
| Present | `present` | late days are Present (as in the web) |
| WFH | `wfh` | a number now (0 for office users) |
| Manual | `manual` | |
| Leave | `leave` | |
| Absent | `absent` | |
| Not synced | `notSynced` | |
| Office trip | `officeTrip` |  |
| (not in the mock) | `entryUnknown`, `inProgress` | `entryUnknown` is "row without entry time"; `inProgress` is today for an office user. Add tiles or fold them into the note line |

## 4. The old web day rule (`day-rule.ts`) and the API

| # | Topic | Web mock (`day-rule.ts`) | API (`calc/day-status.ts`) | Status |
|---|---|---|---|---|
| 1 | **Weekend** | Friday and Saturday (`isWeekend`, PRD FR-ATT-08) | **Friday and Saturday** (`WEEKEND_DAYS = [5, 6]`) | **Resolved.** Both sides, and the sprint and growth-core modules, use Friday and Saturday; Sunday is a working day. Change `WEEKEND_DAYS` in `calc/constants.ts` and `isWeekend` in the web together, and update the golden cases and tests, if the rule ever changes |
| 2 | WFH | online user, no record, no leave: WFH | same (`User.attendanceMode = ONLINE`) | aligned |
| 3 | Order | off, outside, record, leave, WFH, not-synced, absent | weekend, holiday, outside, record, leave, today, WFH, not-synced, absent | one extra rule: an **office** user today without a record and without approved leave is `IN_PROGRESS` (the web shows "not synced"). Approved leave wins for every user, today included, as in the web. Online users today: WFH or LEAVE |
| 4 | Sync condition | `date < today` and the last sync date is after `date` | the day must be inside the window the last successful sync covers: from the 1st of the previous month (counted from the sync) to the day before the sync date; and the user needs an ERP mapping | API is stricter at the start of the window and for users without a mapping |
| 5 | Late | `Late N min` from the record | `lateMinutes` per day | aligned (the API returns the stored value) |
| 6 | Holiday names | not shown | `holidayName` | extra |
| 7 | Office trip | always 0 | counted | API is right |

## 5. Limits (not in the PRD, not built)

Leave and reconciliation have no length limits except 1000 characters for a reason and 500 for a note. A trainee cannot cancel a leave request (no `CANCELLED` status in the schema).

## 6. Version 2: real ERP API

Today the data is dummy (`sourceMode: "SAMPLE"`). In v2 the real Brain Station 23 ERP API fills the one empty slot (`erp/http-erp.client.ts`, see `erp-v2-handover.md`). Nothing in the web or in the response shape changes. Rule for every field below: a value the API cannot know stays `null` or blank. It is never invented and never shown as `0`.

Legend for "API today": **real** = stored data (dummy rows today), **derived** = worked out by `calc/day-status.ts`, **blank** = `null` or missing.

### 6.1 ERP attendance: table columns

| Web column | API field | API today | Source in v2 | Traps |
|---|---|---|---|---|
| Employee | `trainee.name` | real (`User.name`) | same | none |
| Employee ID | `trainee.userId` | real (`User.userId`, e.g. `BS23001`) | same | The web mock shows `Trainee.traineeId`. In the API this is the login `userId`. The **ERP's own employee ID** (`DUMMY-001` today) is a different value (`IdentityMapping`, kind `ERP`) and is not returned. Do not show it as "Employee ID" without a decision |
| Date | `days[].date` | real | same | `YYYY-MM-DD` Dhaka day. The web shows `dd/mm/yyyy` (format the string, do not convert through a local `Date`) |
| Sign-in | `days[].entryTime` | real or blank | ERP check-in, as Dhaka clock time | `HH:mm:ss`; the web mock uses `HH:mm`: cut the seconds. `null` = unknown (never `00:00`). The ERP must send Dhaka local time (open item in the handover) |
| Sign-out | `days[].exitTime` | real or blank | ERP check-out | same. A missing exit is `null` and `workStatus = CHECKOUT_UNKNOWN` |
| Work hours | `days[].workHours` | real or blank | ERP hours **only if the ERP sends it** | The web mock reads `hours` (number) and formats it with `hhmm()`, which turns a missing value into `00:00`. The API field is `workHours` (decimal, e.g. `8.2`) and is `null` when unknown or when the exit is missing. Format `8.2` as `08:12`; show blank or "Unknown" for `null`. The API never calculates hours from entry and exit |
| Working day status | `days[].kind` + `days[].status` | derived | same rule, real data | `kind` `WORKING` = "Working Day"; `WEEKEND` and `HOLIDAY` = "Holiday". `status` `LEAVE` = "Leave". The web mock names its kinds differently (`off`, `outside`, `present`, `late`, `leave`, `wfh`, `not-synced`, `absent`): map from the API statuses, do not recompute |
| Remarks: `Late N min` | `days[].lateMinutes` | real value; `0` when the source gave none | ERP late minutes if it sends them | **`null` vs `0`.** The API returns `null` for a day without a record. For a day with a record it returns the stored number. The database column is `Int @default(0)` and cannot hold `null`, so a record whose source gave no late value is stored as `0`: the API cannot tell "on time" from "unknown". Show "Late N min" only for `N > 0`; never write "on time" from a `0`. A real fix needs a nullable column (schema change, E11) |
| Remarks: `Manual (PM-entered)` | `status = MANUAL` / `source = PM_ENTERED` | real: a PM-entered row (`POST /attendance/manual`) | PM-entered dialog on the PM page | the dialog saves through `POST /attendance/manual`; the route refuses a day that already has a row, a weekend, a holiday and a day outside the training period |
| Remarks: `Sign-out unknown` | `workStatus = CHECKOUT_UNKNOWN` | derived | same | not Absent, not `0` hours |
| Remarks: Absent / Not synced / WFH | `status` `ABSENT` / `NOT_SYNCED` / `WFH` | derived | same | see 7.2 and 7.5 |
| Holiday name | `days[].holidayName` | real (`Sample holiday: ...`) | ERP holiday list (`fetchHolidays`) | the web mock never shows it. Dummy names start with `Sample holiday:` and must be deleted before the first live sync (handover item 6) |
| Source badge | `sourceMode`, `sync.lastRunStatus`, `sync.lastSucceededAt` | real | `LIVE` when `HttpErpClient` is used | not in the web mock. Amber "sample" badge while `SAMPLE`; green "connected" only for `LIVE` with a successful last sync |

### 6.2 ERP attendance: tiles

| Web tile | API field | API today | v2 | Traps |
|---|---|---|---|---|
| Total days | `summary.totalDays` | derived | same | counts **every** date in the range, including `OUT_OF_PERIOD` days. The web mock skips out-of-period days, so its number is smaller |
| Weekend & holidays | `summary.weekendAndHolidayDays` | derived | holidays from the ERP | weekend is Friday and Saturday on both sides (`WEEKEND_DAYS` in `calc/constants.ts`, `isWeekend` in the web) |
| Working days | `summary.workingDays` | derived | same | excludes weekend, holiday and out-of-period days |
| Present | `summary.present` | derived | same | late days are Present. `ENTRY_UNKNOWN`, `MANUAL`, `OFFICE_TRIP`, `WFH` are separate counts, not part of Present |
| WFH | `summary.wfh` | derived (a number; `0` for office users) | same, if the ONLINE-mode source is kept | **ONLINE users.** `User.attendanceMode = ONLINE` makes a record-less, leave-less working day `WFH` and needs no ERP sync. It is the current mode, not a history: a user who changed mode is judged by the current mode for all past days. An ONLINE user never shows Absent. Confirm with the product owner that this is the real WFH rule |
| Manual | `summary.manual` | derived (counts PM-entered rows) | PM-entered dialog (`POST /attendance/manual`) | none |
| Leave | `summary.leave` | derived | same | only **APPROVED** leave counts. A record on the same day wins over leave (the day stays Present). Today without a record is `IN_PROGRESS` for an office user, unless approved leave covers the day (then Leave) |
| Absent | `summary.absent` | derived | same | never stored. Needs: working day, inside the training period, past, no record, no approved leave, an ERP mapping for the user, and a covered day (sync window guess in `syncCoverage`, handover item 7). A gap in the real ERP data would show as Absent |
| Not synced | `summary.notSynced` | derived | same | the web tile exists. The API counts a day as not synced when the user has no ERP mapping or the day is outside the covered window. Keep the tile: it is the honest "we do not know" |
| Office trip | `summary.officeTrip` | derived (the dummy has office-trip days) | ERP office-trip flag | **the web tile is hard-coded to `0`; the API counts real office-trip rows.** Read the tile from `summary.officeTrip` |
| (no tile in the web) | `summary.entryUnknown`, `summary.inProgress` | derived | same | add tiles or fold them into a note. Never fold them into Present or Absent |

### 6.3 Leave

| Web field | API field | API today | Source in v2 | Traps |
|---|---|---|---|---|
| Dates (`start`, `end`) | `start`, `end` | real | same | `YYYY-MM-DD`. The API stores `startDate` / `endDate`; the JSON uses the web names |
| Type | `type` | real, a **label** | same | wire value and web value: `Personal` / `Annual` / `Other approved`. The database enum is `PERSONAL` / `ANNUAL` / `OTHER_APPROVED`. Never send the enum name: it gets a 400 |
| Reason | `reason` | real | same | 1 to 1000 characters, trimmed |
| Days | `days` | derived | same | calendar days, both ends included. Weekends and holidays inside the period are counted. The web mock has no such field |
| Status | `status` | real | same | `PENDING` / `APPROVED` / `DECLINED`. Only APPROVED changes attendance |
| PM note (`review`) | `review` | real; `null` while pending | same | `null`, not `undefined`: the web mock's `review?: string` becomes `string \| null` |
| Reviewer | `reviewerId`, `reviewerName` | real; `null` while pending | same | the id is a PM login (`PM001`). Only the name is returned, never an e-mail |
| Reviewed at | `reviewedAt` | real; `null` while pending | same | ISO instant |
| Created at | `createdAt` | real | same | the web mock stores a date string (`todayISO()`); the API returns an ISO instant |
| Trainee | `traineeUserId`, `traineeName` | real | same | `traineeUserId` is the login `userId` |
| Notifications | none | **blank** | needs a notification service | the web mock notifies the PM on a new request and the trainee on a decision. The API does not. The notifications module is a stub. Keep the bell empty for these events |
| Cancel a request | none | **blank** | needs a `CANCELLED` status (schema change) | not in the schema |
| Overlap | 409 | derived | same | the web mock allows overlapping requests; the API refuses one that overlaps an own pending or approved request |

### 6.4 Reconciliation

| Web field | API field | API today | Source in v2 | Traps |
|---|---|---|---|---|
| Dates | `dates` | real, sorted list | same | the web mock stores one string `recordRef` as `dates:YYYY-MM-DD,YYYY-MM-DD`. The API returns **both**: `dates` (use this) and `recordRef` in the same format. Send `dates` on create, not `recordRef` |
| What is wrong (`reason`) | `reason` | real | same | 1 to 1000 characters |
| Requested | `createdAt` | real | same | ISO instant |
| Status | `status` | real | same | `OPEN` / `RESOLVED`. The web shows OPEN as "Pending" |
| Resolved by / at | `resolvedById`, `resolvedByName`, `resolvedAt` | real; `null` while open | same | the web mock stores no resolver |
| PM note on resolve | none | **blank** | needs a column (schema change) | the web mock has none either |
| Effect on attendance | none | none | PM-entered dialog (`POST /attendance/manual`, only for a day without a row) | **resolving changes no attendance row.** The ERP stays the source of truth. The web text "The ERP records stay unchanged" is correct |
| Trainee | `traineeUserId`, `traineeName` | real | same | a PM sees every user of the workspace; a PM of another workspace gets 404 |
| Notifications | none | **blank** | needs a notification service | same as leave |

### 6.5 Traps in one list

1. **Weekend:** Friday and Saturday on both sides (section 4, row 1). Resolved: keep the two definitions in step.
2. **Office trip tile:** hard-coded `0` in the web; the API counts it.
3. **Not synced tile:** keep it. It comes from the user's ERP mapping and the sync window, and is not a failure.
4. **`lateMinutes`:** `null` only on days without a record. A record without a late value is stored `0` (column default); the API cannot tell it from on time.
5. **Hours:** web `hours` vs API `workHours`; `HH:mm` formatting; `null` is blank or "Unknown", never `00:00`.
6. **Employee ID:** `trainee.userId` (login ID), not the ERP employee ID.
7. **Reconciliation dates:** `dates` (list) vs `recordRef` (text). Both returned.
8. **Leave type:** label on the wire, enum in the database.
9. **Notifications:** missing on the backend.
10. **ONLINE users and WFH:** current `attendanceMode` only; no history; never Absent.
11. **Sample data:** dummy rows look like real ERP rows (`source = ERP`). Clean them before the first live sync (handover item 6).
12. **Total days:** includes out-of-period days in the API.
