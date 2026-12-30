# Upload users (`identity/user-import`)

**Owner:** E11 · **Stories:** DIR-18, DIR-19 · **Requirements:** SRS FR-DIR-015, FR-DIR-016, FR-DIR-017 · **Decision:** [ADR-0017](../../../../../../docs/adr/0017-user-upload-in-two-steps.md)

A PM sends one .xlsx or .csv file of users. The server reads it and answers with every row and every problem, saving nothing. The PM fixes the rows
in the popup (the screen is the next PR) and sends all the rows back. The server checks them again; if any row still has a problem nothing is saved,
otherwise all rows are saved in one transaction: new users are created and emailed, existing users are updated.

## Routes

Both are PM only (`JwtAuthGuard`, `RolesGuard`, `@Roles('PM')`). Responses carry `Cache-Control: no-store`. The shapes are in
`packages/contracts/src/identity/user-import.ts`.

| Route | Body | Answer |
| --- | --- | --- |
| `POST /auth/accounts/imports/preview` | multipart, field `file`, one file | `200 { columns: { matched, unknown, ignored }, rows: [{ rowNumber, action, values, current?, errors }], summary: { total, create, update, withErrors } }` |
| `POST /auth/accounts/imports` | `{ rows: [{ rowNumber, userId, name?, email?, position?, customPosition?, attendanceMode?, resource?, onboardDate?, departureDate?, teamIds?, expertise?, billType?, nonBilledSince?, sbu?, plannedStatus?, experience?, notes? }] }`, at least one row, up to 5 MB | `201 { created, updated, emailNotSent: [{ userId, name }] }`; `400 { rows: [{ rowNumber, errors }] }` when a row has a problem (nothing written); `409` when a row changed while saving (nothing written) |

Other answers: `400 "Upload an .xlsx or .csv file."` (wrong type, wrong content, more than one file), `413 "The file is larger than 5 MB."`, `400` for an empty
file, a file without an Employee ID column, or two headings that fill the same field (the message names them), `401`, `403`, `429` (save only).

## Files

| File | What it holds |
| --- | --- |
| `columns.ts` | Heading names for each field, the headings that are ignored (Duration, Duration (Days)), the rule that matches a heading (letters and digits, lower case) |
| `values.ts` | Date reading (`YYYY-MM-DD`, `DD/MM/YYYY`, `D/M/YYYY`, `DD-MM-YYYY`), matching of position, attendance mode and user type against the saved value or its label |
| `file-reader.ts` | Reads an .xlsx (exceljs) or .csv into rows of text: type and content check, size, first worksheet, first non-empty row as headings, empty rows skipped |
| `row-checker.ts` | Pure function: checks every row against the workspace's users, PMs, emails and teams and says what each row would do (create or update) |
| `user-import.service.ts` | `preview` and `save`: loads the data once, runs the checker, hashes the passwords, writes in one transaction, sends the emails |
| `user-import.controller.ts` | The two routes, the guards, the multer limits and the messages of the upload errors |
| `save-import.dto.ts` | Shape check of the save body (the rules are in the checker, not here) |

## Rules to keep when changing it

- A row is matched by Employee ID only. An empty cell keeps the saved value. The upload never archives a user, never clears a Central R&D detail and
  never removes a user from a team.
- The preview and the save use the same checker. A rule of Add user or Edit user lives in its own module (`departure-rules.ts`,
  `central-rnd-details.ts`, `NEW_ACCOUNT_ID_FORMAT`) and is imported here, not copied.
- A temporary password is a secret: it is generated and hashed before the transaction, stored hashed, put only in the account email, and never
  returned, logged, or put in an error, a notice or an event. Log lines hold counts, the PM id and the workspace id only.
- Emails go out after the commit, at most 5 at a time. A failed mail is reported in `emailNotSent` and never undoes the save. Each attempt writes one line `security_event=import_account_mail account=<id> delivered=<true|false> transport=<...>` (or `reason=exception`), made by `logMailAttempt` with its own event name; the save itself writes `security_event=users_imported created=<n> updated=<m> by=<pmId> workspace=<id>`.
- No migration: the upload uses User, Membership, Credential and the notice table.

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

## Tests

Unit: `file-reader.spec.ts`, `values.spec.ts`, `row-checker.spec.ts`, `user-import.service.spec.ts` (rollback, nothing written on a problem, mail failure,
no password in any answer, log, error or notice). Controller: `user-import.controller.spec.ts` (401, 403, PM answers, limits). HTTP end to end on a real
PostgreSQL: `apps/api/test/user-import.e2e-spec.ts`.
