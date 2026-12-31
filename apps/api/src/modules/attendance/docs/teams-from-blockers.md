# Teams meeting records from the DS sheet Blockers column

Written for: the developer who maintains attendance, and later the developer who connects the real Teams API.

## 1. Why this exists

There is no Teams API. The PM already writes notes about the Daily Sprint (DS) in the **Blockers** column of the DS sheet, for example "Did not attend the DS meeting" or "DS file not updated on time". This route reads those notes and shows them as Teams-style records. Nothing is stored. Every call reads the cells again, so a changed note changes the result at once.

Only the `BLOCKERS` column of the DS sheet is read (`DsSheetCell`, written by the PM). The `blocker` field of a sprint task (written by the trainee) is **not** read.

This is a cross-module read: `DsSheetCell` belongs to the sprint module, which exports no read service for it yet. The attendance service reads the table directly with Prisma, read only, with an explicit `select` and `workspaceId` in the query. See "Note for the sprint owner" at the end of this file. When sprint exports a read service, switch to it. The sprint owner should know about it. If the sprint module changes that table, this query must change too.

## 2. Route

`GET /attendance/meetings?traineeId=&from=&to=` Roles: PM and USER (the login role of a trainee). Read only.

Same rules as `GET /attendance/erp`:
- A trainee reads only their own data. `traineeId` is ignored.
- A PM may send `traineeId` (the user must be in the PM's workspace, else 403). Without `traineeId` a PM gets the notes of all active users of the workspace, and `trainee` in the response is `null`.
- **What the text field holds.** The DS sheet is a PM-only area. A PM gets the full cell text. A trainee gets only a fixed label of the kind ("Did not attend the DS meeting", "Did not join the DS meeting on time", "DS file not updated on time"), never the PM's own words.
- `from` and `to` are valid `YYYY-MM-DD` dates, `from <= to`, at most 62 days (else 400).
- No login gives 401. Another role gives 403.

## 3. Response

```json
{
  "source": "DS_SHEET_BLOCKERS",
  "note": "Derived from the Blockers column of the DS sheet. There is no Teams API.",
  "trainee": { "userId": "BS23001", "name": "Demo Trainee" }, // null when a PM asks for all users
  "items": [
    {
      "id": "BS23001|2026-11-18|FILE_NOT_UPDATED_ON_TIME",
      "traineeUserId": "BS23001",
      "traineeName": "Demo Trainee",
      "teamsIdentity": null,
      "date": "2026-11-18",
      "meeting": "DS file",
      "kind": "FILE_NOT_UPDATED_ON_TIME",
      "status": "FILE_NOT_UPDATED_ON_TIME",
      "scheduledStart": null,
      "firstJoin": null,
      "intervals": [],
      "durationMinutes": null,
      "lateMinutes": null,
      "text": "DS file not updated on time; joined the DS meeting late",
      "recordedBy": "PM note"
    }
  ]
}
```

Newest date first. No e-mail address is ever returned.

The field names are the ones of the web type `MeetingAttendance` of the old browser mock (removed on 2026-12-13; the shape served now is `AttendanceMeetingRecord` in `packages/contracts/src/attendance/index.ts`): `id`, `traineeUserId`, `teamsIdentity`, `meeting`, `scheduledStart`, `firstJoin`, `intervals`, `durationMinutes`, `lateMinutes`, `status`. The extra fields are `date`, `kind`, `text`, `traineeName` and `recordedBy`.

What is filled from the blockers text: `traineeUserId`, `meeting`, `status`, `date`, `text`. Everything that a real Teams API would know is left blank: `teamsIdentity`, `scheduledStart`, `firstJoin`, `durationMinutes`, `lateMinutes` are `null`, and `intervals` is `[]`. Nothing is invented and nothing is `0`.

| `kind` and `status` | `meeting` | Meaning |
|---|---|---|
| `NOT_ATTENDED` | DS meeting | The PM wrote that the trainee did not attend |
| `NOT_ON_TIME` | DS meeting | The trainee did not join on time |
| `FILE_NOT_UPDATED_ON_TIME` | DS file | The DS file was not updated on time. This is a file event, not a meeting |

For one cell, `NOT_ATTENDED` wins over `NOT_ON_TIME`: a person who did not attend was not late.

## 4. The phrase table (how to change it)

The phrases are in one place: `PHRASES` in `meetings/blocker-parser.ts`. Matching is case-insensitive. Punctuation, hyphens and repeated spaces do not matter. "n't" is read as "not". A cell can hold several notes, separated by `;` `,` `.` a new line or "and".

"DS" also matches "daily sprint", "daily scrum" and "daily stand-up". "the" and the word "meeting" are optional.

| Kind | Recognised (examples) |
|---|---|
| NOT_ATTENDED | did not attend the DS meeting · didn't attend · has not attended · absent from the DS meeting · missed the DS meeting |
| NOT_ON_TIME | did not join the DS meeting on time (or "in time", "timely") · joined the DS meeting late · late to / for the DS meeting · not timely join |
| FILE_NOT_UPDATED_ON_TIME | DS file not updated (on time) · did not update the DS file (on time) · the DS file was not updated · "DS sheet" works like "DS file" |

Not recognised on purpose (no record): "did not join the DS meeting" with no "on time" (not clear if it means absent or late), text about other meetings, "attended the DS meeting", "did not miss the DS meeting", and any unrelated note such as "waiting for API access".

To add a phrase: add a pattern string to the right kind in `PHRASES`, then add a line to `blocker-parser.spec.ts`. English only.

## 5. What is not done

- **No storage.** Records are derived at read time. There is no history: if the PM edits or deletes the note, the record is gone. `MeetingAttendance` is not written (it has no NOT_ATTENDED status).
- **No Teams details.** The web Teams tab shows richer data (first join, merged intervals, duration, late minutes). We cannot know them, so they are blank.
- **`FILE_NOT_UPDATED_ON_TIME` is a DS-file event, not a meeting.** It is in the same list so that both are read together. The `meeting` field says "DS file".
- **The web must show three new statuses.** The web enum and the database enum have only `ATTENDED`, `REPORT_PENDING` and `UNMAPPED`. This route returns `NOT_ATTENDED`, `NOT_ON_TIME` and `FILE_NOT_UPDATED_ON_TIME`. The web table (`apps/web/src/features/attendance/components/meeting-records-table.tsx`, used by the PM Teams tab) shows a label and a colour for each ("Did not attend", "Did not join on time", "File not updated on time") and does not treat an unknown status as "Attended".
- **No notification** and no sync run. It is a plain read.

## 6. Weekend

The weekend is Friday and Saturday on both sides (`WEEKEND_DAYS` in `calc/constants.ts`, `isWeekend` in `apps/web/src/lib/utils.ts`). This route does not look at weekends: it returns every note found in the range.

## 7. Version 2: when the real Teams API arrives

Replace the derived values with real ones, field by field. The web column names are those of `MeetingRecordsTable` in `apps/web/src/features/attendance/components/meeting-records-table.tsx`.

| Field | Today | Where the real value comes from in v2 | Web column |
|---|---|---|---|
| `id` | Derived: `userId\|date\|kind` | The stored `MeetingAttendance.id` | (not shown) |
| `traineeUserId` | From the DS sheet cell (the user of the row) | `MeetingAttendance.userId` after the Teams identity is mapped; `null` while unmapped | User / identity |
| `traineeName` | From `User.name` | Same | User / identity |
| `teamsIdentity` | Blank (`null`) | The display name or e-mail that Teams sends for the participant (`MeetingAttendance.teamsIdentity`) | User / identity (shown in red when unmapped) |
| `meeting` | Fixed text: "DS meeting" or "DS file" | The meeting subject from Teams (`MeetingAttendance.meeting`), for example "Daily Scrum". The DS-file event has no Teams source | Meeting |
| `scheduledStart` | Blank (`null`) | The scheduled start of the meeting from Teams (`MeetingAttendance.scheduledStart`) | Scheduled start |
| `firstJoin` | Blank (`null`) | The first join time of the participant (`MeetingAttendance.firstJoinAt`) | First join |
| `intervals` | Blank (`[]`) | The join and leave intervals, merged (`MeetingInterval` rows) | Intervals (merged) |
| `durationMinutes` | Blank (`null`) | The sum of the merged intervals (`MeetingAttendance.durationMinutes`) | Duration |
| `lateMinutes` | Blank (`null`) | Minutes between `scheduledStart` and `firstJoin`, `0` when on time (`MeetingAttendance.lateMinutes`) | Late |
| `status` | Derived from the text: NOT_ATTENDED, NOT_ON_TIME, FILE_NOT_UPDATED_ON_TIME | `ATTENDED`, `REPORT_PENDING` or `UNMAPPED` from Teams data (`MeetingAttendance.status`) | Status |
| `date` | The date of the DS sheet cell | The date of `scheduledStart` (Dhaka day) | Scheduled start |
| `kind` | Same as `status` | Remove, or keep only for notes | (not shown) |
| `text` | The PM's original text | Remove, or show the PM's note as a remark next to the Teams data | (not shown) |
| `recordedBy` | Fixed: "PM note" | Remove, or "Teams" | (not shown) |

Traps for the future developer:
1. **The status enum.** The web and the database have only `ATTENDED`, `REPORT_PENDING`, `UNMAPPED`. This route returns three other values, derived at read time. When real Teams data arrives, decide what the three derived values become. A late join is `ATTENDED` with `lateMinutes > 0`. A person who never joined has no Teams row, so "did not attend" has no status in the database today. Adding one is a schema change (migration) and needs the team's agreement. Do not mix the two sets of values in one list without a clear rule.
2. **Unmapped identities.** Teams sends a name, not our user ID. A row whose identity is not mapped has `traineeUserId = null` and status `UNMAPPED`, and counts for nobody until a PM maps it. The derived records of this route always have a user, so this case does not exist today.
3. **A pending report is not an absence.** `REPORT_PENDING` means the meeting report is not in yet. Never show it as "did not attend", and never turn it into an absence.
4. **`lateMinutes`: `null` is not `0`.** `null` means unknown (no Teams data, or no report yet). `0` means "joined on time". Today every record has `null`. Never fill a `0` where the value is unknown.
5. **Free text and phrase matching are a stopgap.** The blocker text is written by the PM in free words. The phrase matching can miss a note ("did not join the DS meeting") or, rarely, read a note the PM did not mean. Remove `blocker-parser.ts` and this route's reading of `DsSheetCell` when the real data exists. Until then, keep the phrase table short and tested.
6. **No history.** Derived records vanish when the note is edited. Real records are stored.
7. **Cross-module read.** Remove the direct read of `DsSheetCell` when this route is replaced, so attendance no longer depends on the sprint tables.

## 8. Files

- `meetings/blocker-parser.ts`, `meetings/blocker-parser.spec.ts`: the phrase table and the pure parser .
- `meetings/meetings.service.ts`, `meetings/meetings.controller.ts`, `meetings/meetings.dto.ts`: the route.
- `meetings/meetings.e2e-spec.ts`: shapes, scope, roles, 401, 400, workspace isolation, empty result, and that a trainee never gets the PM's own words.
- `attendance.module.ts` (registers the controller and service) and `apps/api/test/support/modules/attendance/sync/fake-prisma.ts` (adds the `dsSheetCell` collection for tests): the only existing files touched.

## 9. Future option

If the team wants history, store the records with a migration: add `NOT_ATTENDED` and `NOT_ON_TIME` to `MeetingAttendanceStatus` and a note column (or a separate table), and write them from a PM action instead of a text match. That changes `schema.prisma` and needs the team's agreement.

## Note for the sprint owner

The attendance module reads the sprint module's `DsSheetCell` table, read only: only the column `BLOCKERS`, with an explicit `select` of `userId`, `date`, `column` and `value`, scoped by workspace and by the PM's users (`apps/api/src/modules/attendance/meetings/meetings.service.ts`). It is used by `GET /attendance/meetings`. The sprint module exports no read service for this yet. If you change the names or the meaning of those four fields, or if you export a read service, tell attendance: the attendance read would move to it.
