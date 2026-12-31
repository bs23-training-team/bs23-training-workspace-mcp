# Upload users (`identity/user-import`)

**Owner:** E11 · **Stories:** DIR-18, DIR-19, DIR-20 · **Requirements:** SRS FR-DIR-015 to FR-DIR-019 · **Decisions:** [ADR-0017](../../../../../../docs/adr/0017-user-upload-in-two-steps.md) (two steps, all or nothing) and [ADR-0018](../../../../../../docs/adr/0018-monthly-user-upload.md) (the monthly sync: defaults, warnings, missing users)

A PM sends one .xlsx or .csv file of users, optionally for one user type (for example Central RND). The server reads it and answers with every row, its errors
and its warnings, saving nothing. The PM fixes the rows (the Upload users screen on All Users shows them, with the user type, the warnings and the missing users) and sends the rows back. The server checks them again; if any new row still has an error nothing is saved, otherwise all rows are saved in one
transaction: new users are created (with a default for an empty position, attendance mode or onboarding date) and emailed, existing users are updated,
the users the PM chose are archived, and the rows marked `skip` are left out.

## Routes

Both are PM only (`JwtAuthGuard`, `RolesGuard`, `@Roles('PM')`). Responses carry `Cache-Control: no-store`. The shapes are in
`packages/contracts/src/identity/user-import.ts`.

| Route | Body | Answer |
| --- | --- | --- |
| `POST /auth/accounts/imports/preview` | multipart, field `file`, one file; optional field `userType` (`TRAINEE`, `CENTRAL_RND`, `INDUSTRIAL_ATTACHMENT`, `SBU`; empty = none, anything else 400) | `200 { columns: { matched, unknown, ignored }, rows: [{ rowNumber, action: create\|update\|skip, values, current?, errors, warnings, autoFilled }], summary: { total, create, update, withErrors, skip, withWarnings }, missing? }`. `missing` is only there with a `userType`. `current` of an update row also has `autoFilledFields` |
| `POST /auth/accounts/imports` | `{ rows: [{ rowNumber, userId, name?, email?, position?, customPosition?, attendanceMode?, resource?, onboardDate?, departureDate?, teamIds?, expertise?, billType?, nonBilledSince?, sbu?, plannedStatus?, experience?, notes?, decision?: 'add'\|'skip' }], userType?, archive?: { userIds, reason, note } }`, at least one row, up to 5 MB | `201 { created, updated, skipped, archived, emailNotSent: [{ userId, name }] }`; `400 { rows: [{ rowNumber, errors }] }` when a new row has an error (nothing written); `400` with a message naming the user when an `archive` id is in the file or is not an active user of that type, or when the note or reason is missing, or when users are archived without `userType`; `409` when a row changed while saving, or a user to archive was archived meanwhile (nothing written) |

Every new field is optional and means today's behaviour when left out, and every answer only gained fields, so the screen of PR #76 (rows only in; `created`, `updated`, `emailNotSent` out) works without a change. Two differences: a request without a `userType` also gets defaults and warnings where it used to get "is required" errors, and the existing field `action` of a preview row can now also be `skip` (the old screen shows such a row like an update and the save leaves it out). The API answers with `UserImportMonthlyPreviewResponse` (rows: `UserImportPreviewRow`); the older contract names `UserImportPreviewResponse` and `UserImportRowResult` were removed when the web moved to this shape.

Other answers: `400 "Upload an .xlsx or .csv file."` (wrong type, wrong content, more than one file), `413 "The file is larger than 5 MB."`, `400` for an empty
file, a file without an Employee ID column, or two headings that fill the same field (the message names them), `401`, `403`, `429` (save only).

An .xlsx is a zip, and ExcelJS unpacks all of it into memory, so before it loads the file the preview reads only the zip's central directory (`zip-directory.ts`) and answers
`400 "The file is too large when unpacked. Split it into smaller files."` when the parts unpack to more than 50 MB in total or there are more than 1,000 parts. A zip whose
directory cannot be read (cut off, not a zip) gets the message of a wrong file type. The save answers a refused archive target (a user of the file, or not an active user of
the file's type) with `400` and `code: "IMPORT_ARCHIVE_TARGET"` next to the message (`USER_IMPORT_ARCHIVE_TARGET_CODE` in the contracts); the screen recognises it by the code.

## Files

| File | What it holds |
| --- | --- |
| `columns.ts` | Heading names for each field, the headings that are ignored (Duration, Duration (Days)), the rule that matches a heading (letters and digits, lower case) |
| `values.ts` | Date reading (`YYYY-MM-DD`, `DD/MM/YYYY`, `D/M/YYYY`, `DD-MM-YYYY`), matching of position, attendance mode and user type against the saved value or its label |
| `file-reader.ts` | Reads an .xlsx (exceljs) or .csv into rows of text: type and content check, size, the unpacked-size check of an .xlsx, first worksheet, first non-empty row as headings, empty rows skipped |
| `zip-directory.ts` | Reads only the central directory of a zip (entry count and the unpacked size it states, zip64 included) without unpacking anything |
| `row-checker.ts` | Pure function: checks every row against the workspace's users, PMs, emails and teams and says what each row would do (create, update or skip), its errors, warnings and defaults (`autoFilled`, and the plan that is saved). `DEFAULT_POSITION_NAME` ("Not set") is the position name of a defaulted position |
| `user-import.service.ts` | `preview` (also the missing list) and `save`: loads the data once, runs the checker, hashes the passwords, writes the rows and the archives in one transaction, sends the emails |
| `user-import.controller.ts` | The two routes, the guards, the multer limits and the messages of the upload errors |
| `save-import.dto.ts` | Shape check of the save body and of the preview form field `userType` (the rules are in the checker, not here) |

## Rules to keep when changing it

- A row is matched by Employee ID only. An empty cell keeps the saved value. The upload never clears a Central R&D detail and never removes a user from
  a team. It archives a user only when the save names the user in `archive` (an active user of the chosen type who is not in the file), never by omission.
- Only an Employee ID (`BS` and four digits), a name, an email and, for a new user who is not Central RND, a departure date block a new row; everything
  else is a warning with a default (new user) or a value that is not applied (update). A row with no ID, an archived user, or an ID of a PM or another
  workspace is skipped with the reason as a warning. Do not turn a warning into an error without a new ADR.
- A defaulted position is Other with the position name `DEFAULT_POSITION_NAME`, because the database CHECK `chk_user_custom_position` needs a name. The
  fields that got a default are in `User.autoFilledFields` (only `position`, `attendanceMode`, `onboardDate`). Edit user empties the list; Activate does not.
- The archive is the directory module's plain function `archiveUserInTransaction` (`directory/user-archive-write.ts`), called with the transaction
  client of the save. Identity does not import a Directory service (Directory imports Identity). Do not copy the archive write here.
- The preview and the save use the same checker. A rule of Add user or Edit user lives in its own module (`departure-rules.ts`,
  `central-rnd-details.ts`, `NEW_ACCOUNT_ID_FORMAT`) and is imported here, not copied.
- The unpacked-size check (50 MB, 1,000 parts) uses the sizes the file states about itself. An honest file that unpacks to gigabytes is refused in milliseconds; a file made to
  lie about its sizes is not stopped by it (JSZip, inside ExcelJS, notices only after it has unpacked the entry: a 512 MB entry stated as 100 bytes raised the process memory
  by about 300 MB before the error). Stopping that needs an inflate with a byte cap for each entry; do not describe the check as a guarantee.
- A temporary password is a secret: it is generated and hashed before the transaction, stored hashed, put only in the account email, and never
  returned, logged, or put in an error, a notice or an event. Log lines hold counts, the PM id and the workspace id only.
- Emails go out after the commit, at most 5 at a time. A failed mail is reported in `emailNotSent` and never undoes the save. Each attempt writes one line `security_event=import_account_mail account=<id> delivered=<true|false> transport=<...>` (or `reason=exception`), made by `logMailAttempt` with its own event name; the save itself writes `security_event=users_imported created=<n> updated=<m> skipped=<s> archived=<a> by=<pmId> workspace=<id>`.
- One additive migration (`20261230133052_user_auto_filled_fields`): `User.autoFilledFields`. Otherwise the upload uses User, Membership, Credential, FeedbackVersion (the archive history line) and the notice table.

## Measured times

Measured on 2026-12-30 on an Apple M2 MacBook Air (8 cores, 8 GB, macOS 26.0.1, Node v26.13.0) with PostgreSQL 18.6 in Docker on the same machine: the
local development database, in a throwaway workspace that was removed afterwards. The files were generated for the measurement from made-up rows (16
columns, every tenth row Central R&D, two teams) and were not kept or committed. The mail transport was a stand-in that delivers at once, so mail time is
not in the numbers. Each time is one HTTP round trip.

| Rows | File | Size | Preview | Save, all new users | Save, same IDs again (all updates) |
| --- | --- | --- | --- | --- | --- |
| 1,000 | .xlsx | 68 KB | 131 ms | 9,607 ms | 715 ms (preview 102 ms) |
| 1,000 | .csv | 215 KB | 77 ms | 10,056 ms | not measured |
| 5,000 | .xlsx | 315 KB | 1,058 ms | 53,355 ms | 4,350 ms (preview 529 ms) |
| 5,000 | .csv | 1.06 MB | 213 ms | 53,525 ms | not measured |

Reading and checking 5,000 rows takes about a second. Updating 5,000 users takes about 4 seconds. Creating users is the slow part: each new user needs a
password hash (about 10 ms each on this machine), so 5,000 new users in one request take about 53 seconds. No gateway in front of the API was measured; a
request that a proxy or the browser drops before then would lose the answer even if the save finished.

Measured again on 2026-12-30 for the monthly upload ([ADR-0018](../../../../../../docs/adr/0018-monthly-user-upload.md)), same machine and method, here on
the local **test** database, one run (the first preview is the first request after the app starts, so it includes warm-up):

| Request | Rows | Preview | Save |
| --- | --- | --- | --- |
| 16 columns, every tenth row Central R&D, two teams, no user type: all new users | 1,000 | 213 ms | 9,545 ms |
| The same IDs again (all updates) | 1,000 | 108 ms | 664 ms |
| Central R&D file of only ID, name and email, `userType` set: all new users with defaults (the preview also builds the missing list) | 1,000 | 35 ms | 9,284 ms |
| The next month: 900 of them in the file (updates) and the 100 missing archived in the same save | 900 | 50 ms | 610 ms |

The defaults, `autoFilledFields` and the archive of 100 users add nothing visible: a save of new users is still dominated by one password hash for each.

### Memory of a preview

Measured on 2026-12-31, same machine and method (the built API, `node dist/main.js`, against the local development database; RSS of the API process from `ps`, sampled every
20 ms; the PM logged in first). The file was generated from made-up rows: 9,000 rows, 10 columns, a note of about 1,400 characters each, 4.94 MB as an .xlsx and 18.1 MB
unpacked (16 parts), not kept or committed.

| | RSS |
| --- | --- |
| API idle, after the PM logged in | 344 MB |
| Preview 1 of the 4.94 MB file (0.99 s): highest value while it ran | 501 MB (+157 MB) |
| 5 seconds after preview 1 | 420 MB |
| Preview 2 (0.87 s): highest value | 452 MB |
| Preview 3 (0.86 s): highest value, and 5 seconds later | 452 MB, 443 MB |
| A 1 MB zip that honestly unpacks to 1 GB (refused: unpacked size), 11 ms | 391 MB before, 391 MB after |

The memory is not given back at once (the runtime keeps freed pages for a while), which is why preview 2 starts higher than preview 1 ended. A file of that size needs about
150 MB on top of the idle process. The API runs on one small free Render instance ([ADR-0006](../../../../../../docs/adr/0006-hosting-on-free-plans.md)); compare this number with the memory of that
instance in the Render dashboard before the files get larger or several PMs upload at the same moment.

## Tests

Unit: `file-reader.spec.ts` (also the unpacked-size and part limits and a corrupt zip), `zip-directory.spec.ts` (the central directory reader), `values.spec.ts`, `row-checker.spec.ts` (errors, warnings, skips, defaults, the incomplete mark), `user-import.service.spec.ts` (rollback, nothing written on a problem, mail failure,
no password in any answer, log, error or notice; the user type, the missing list, `skip`, the archive in the same transaction, and the request and answer shapes of PR #76), `directory/user-archive-write.spec.ts` (the archive write). Controller: `user-import.controller.spec.ts` (401, 403, PM answers, limits). HTTP end to end on a real
PostgreSQL: `apps/api/test/user-import.e2e-spec.ts`.
