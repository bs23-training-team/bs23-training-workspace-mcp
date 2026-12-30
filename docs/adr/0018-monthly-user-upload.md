# ADR-0018: The user upload is a monthly sync of one user type: defaults and warnings instead of required cells, and the missing users are kept or archived

- **Status:** Accepted (E11)
- **Date:** 2026-12-30
- **Related:** SRS FR-DIR-015 to FR-DIR-019; stories DIR-18, DIR-19, DIR-20; [ADR-0017](0017-user-upload-in-two-steps.md) (what this changes), [ADR-0007](0007-database-change-rules.md) (one additive migration), [ADR-0005](0005-modular-monolith.md) (the archive write is shared as a plain function)

## Context

ADR-0017 made the upload safe: check first, save second, all or nothing. In use, the file is not a one-time list of new users. For Central R&D it is a monthly file: most rows are users who are already there, a few are new, and some users from last month are no longer in it. Two things made the first version hard to use for that file:

- **Required cells.** A new user needed a position, an attendance mode, a user type, an onboarding date and (except Central R&D) a departure date. The Central R&D file has none of the first four. Every row failed until the PM invented values by hand.
- **No answer to "who is not in this month's file?"** The upload never archives (ADR-0017, decision 5), so the PM compared the file with the list by eye.

## Decision

1. **A user type for the whole file (optional).** The preview takes an optional multipart field `userType` (`TRAINEE`, `CENTRAL_RND`, `INDUSTRIAL_ATTACHMENT`, `SBU`) and the save takes the same optional `userType`. With it, an empty User Type cell means that type, and the preview lists the missing users (decision 5). Without it, today's behaviour stays: an empty User Type cell is a trainee and there is no missing list. An explicit, readable User Type cell always wins over the chosen type.
2. **Only four things block a new row** (they are errors, and any error stops the whole save): an Employee ID in the format `BS` and four digits; a name; an email that is valid and not used by any account; and, for a new user who is not Central R&D, a departure date that passes the Add user rules. A repeated Employee ID or email inside the file is an error as well. Everything else is a **warning**.
3. **A new user gets defaults for what is empty or cannot be read:** position Other, attendance mode Physical, onboarding date = the day of the upload (Asia/Dhaka), and user type = the chosen type (or trainee). The fields that got a default are stored in the new column `User.autoFilledFields` (`text[]`, default empty; only `position`, `attendanceMode`, `onboardDate`, enforced by a CHECK). The screens read it to mark the user "Incomplete". Central R&D details and teams stay optional: empty means not set.
4. **Everything else is a warning, never an error.** A value that cannot be read, or breaks a rule, is treated as empty: a new user gets the default and the warning says so; on an existing user the value is not applied and the warning says which. A changed email that is invalid or already used keeps the current email. Every rule of Edit user still applies to an update, so the upload can never save a value that Edit user would refuse. An empty cell still never clears a value. A row without an Employee ID, an archived user, or an ID that belongs to a PM or to another workspace is **skipped** with the reason as a warning; it is never saved and nothing is said about the other account.
5. **Missing users.** With a `userType` the preview answers `missing`: the active users of the PM's workspace of that type whose Employee ID is not in the file (ID, name, email, bill type, SBU, non-billed date). A trainee is never in the missing list of a Central R&D upload. Looking changes nothing.
6. **The PM decides in the same save.** Each row may carry `decision: "add" | "skip"` (default add; a skipped row is not checked and not saved). The save may carry `archive: { userIds, reason, note }` with a reason from the Archive user list and a required note. Every ID must be an active user of this workspace of the chosen type and not in the file, otherwise 400 naming the user. The archive writes exactly what Archive user writes (the archive date and a history line `[System] Archived - <reason>. <note>`), **in the same transaction** as the users: any failure rolls everything back, archives included. A user archived by someone else since the check stops the save with 409 naming the user. The answer gains `skipped` and `archived` next to `created`, `updated` and `emailNotSent`.
7. **Edit user clears the mark; Activate does not.** Saving Edit user (`PUT /directory/users/:userId`) sets `autoFilledFields` to empty, because the PM has now looked at the user. A later upload that fills one of the marked fields with a value removes that field from the list. Add user always stores an empty list. Activating an archived user does not touch it. The list and profile answers, and the preview's `current` of an update row, gain `autoFilledFields`; the export is unchanged.
8. **One migration, additive.** `User.autoFilledFields TEXT[] NOT NULL DEFAULT '{}'` and its CHECK. Every existing user gets an empty list.
9. **The archive write is a plain function that takes a transaction client.** The upload (identity) must archive in its own transaction, but Directory already imports Identity, so Identity cannot import a Directory service (a module cycle). The write lives in `directory/user-archive-write.ts` (`checkArchiveInput`, `archiveUserInTransaction`); `UserArchiveService` calls it too, so Archive user and the upload can never write different history. **A module may export a plain function that takes a transaction client, so a write can share a caller's transaction; the owner module keeps the code and its tests.** (Identity already imports `directory/departure-rules.ts` the same way.) The write is added to the known cross-module writes of `docs/adr/0005-modular-monolith.md` and `docs/repo-structure.md`.

### A default position and the existing CHECK

The database already has a CHECK (`chk_user_custom_position`, migration `20261201120400`): the position Other must have a non-empty custom position name. The first wording of this decision said a defaulted position would have `customPosition` null. That row would be refused. We chose **not to relax the CHECK** in this change, so the migration stays additive (ADR-0007): a defaulted position is stored as Other with the custom position name **"Not set"** (`DEFAULT_POSITION_NAME` in `row-checker.ts`), and `autoFilledFields` contains `position`, which is what says the name is a placeholder. Edit user (or a later upload with a real position) replaces it. If E11 prefers a null name, the CHECK must be relaxed in a separate, agreed migration.

## What changes from ADR-0017

| ADR-0017 | Now |
| --- | --- |
| Decision 4: an ID of a PM, another workspace or an archived user is an error on the row | A skipped row with the reason as a warning; the rest of the file can still be saved |
| Decision 5: an empty cell keeps the value; **nobody is archived by omission** | An empty cell still keeps the value, and nobody is archived by omission: the PM picks the users to archive, with a reason and a note, in the save |
| Cells that a new user needed (position, attendance mode, user type, onboarding date) | Defaults, marked in `autoFilledFields`, never an error |
| Any bad value is an error on the row | A warning, and the value is treated as empty (unreadable) or not applied (an update) |
| Consequences: "no migration" | One additive migration |
| Answers `{created, updated, emailNotSent}` and `{columns, rows, summary}` | Only gained fields; a request with only `rows` works as before |

Decisions 1, 2, 3, 6 and 7 of ADR-0017 stand, and so does the matching by Employee ID in decision 4: two routes, the server checks again inside the transaction, all or nothing (any error stops the save), temporary passwords made on the server and only emailed, 5 MB.

## Measured

Measured on 2026-12-30 with the same method as ADR-0017: Apple M2 MacBook Air (8 cores, 8 GB, macOS 26.0.1, Node v26.13.0), PostgreSQL 18.6 in Docker on the same machine, here the local **test** database, in a throwaway workspace that was removed afterwards; made-up rows; a mail stand-in that delivers at once; one HTTP round trip each; one run. The first preview is the first request after the app starts, so it includes warm-up.

| Request | Rows | Preview | Save |
| --- | --- | --- | --- |
| 16 columns, every tenth row Central R&D, two teams, no user type: all new users | 1,000 | 213 ms | 9,545 ms |
| The same IDs again (all updates) | 1,000 | 108 ms | 664 ms |
| Central R&D file with only ID, name and email, `userType` set: all new users (defaults); the preview also builds the missing list | 1,000 | 35 ms | 9,284 ms |
| The next month: 900 of those users in the file (updates) and the 100 missing archived in the same save | 900 | 50 ms | 610 ms |

The new save costs what the first one cost: creating users is dominated by one password hash for each (about 9 to 10 ms a user), and the defaults and the `autoFilledFields` write add nothing visible. Archiving 100 users (a conditional update and a history row each) is inside the 610 ms.

## Alternatives considered

- **Keep the cells required and give the PM a template:** the Central R&D file is made by another team and has no such columns.
- **Make the PM choose the missing users in a second request:** the PM could archive users after a save that failed half way, and nothing would tie the archive to the file. One save with the archive inside keeps one all-or-nothing rule.
- **Archive every user missing from the file automatically:** a column left out by mistake, or the wrong file, would archive a whole team. The PM decides, with a reason and a note.
- **A new HTTP route for the archive:** the same transaction would not be shared; two requests could leave a half-finished month.
- **Import `UserArchiveService` into the upload:** a cycle between Identity and Directory (Directory imports Identity). A plain function that takes the transaction client has no cycle and no second copy of the rule.
- **Copy the archive write into Identity:** two copies of the history text would drift apart.
- **Relax `chk_user_custom_position` so a default position has no name:** a destructive-looking change to a rule other modules rely on, and not additive without E11's agreement (ADR-0007).
- **A separate table for the incomplete mark:** one text array on User is read with every list row and needs no join.

## Consequences

- The screen of PR #76 keeps working against this API without a change: every new request field is optional and means today's behaviour when left out, and every answer only gained fields, with one exception: the existing field `action` of a preview row can now also be `"skip"` (decision 4). The screen has no case for it, so it shows a skipped row like an update, and the save leaves the row out, so nothing breaks. The contract kept `UserImportPreviewResponse` (with `action` create or update) exactly as that screen read it, and the API answers with `UserImportMonthlyPreviewResponse`, whose rows have `UserImportPreviewRow` (`action` also `"skip"`); PR #78 moved the web to the new names, and the two old names (`UserImportPreviewResponse`, `UserImportRowResult`) were then removed from the contract. (Another visible difference: a request **without** `userType` also gets defaults, warnings and the incomplete mark where it used to get "is required" errors, and a row with no Employee ID, an archived user or an ID of a PM is skipped where it used to be an error. Both were decided on purpose.)
- The screen (PR #78) shows the warnings, the "Incomplete" mark and the missing users with a keep or archive choice.
- A user who got a default position carries the custom position name "Not set" until Edit user or a later upload gives a real position.
- Edit user is the only way the mark goes away without a value in a file; a PM who saves Edit user without changing anything clears it.
- The upload now writes the archive date and the history line through directory's code, in the upload's transaction. `docs/repo-structure.md` and ADR-0005 list it.
- The log line of a save now carries `skipped` and `archived` as well as `created` and `updated`; it still holds counts, the PM and the workspace only.
- The screen is on All Users (PR #78): the user type is chosen before the file, the check step has four sections (new users, existing users, users not in the file, rows skipped by the system), and the Incomplete mark shows in All Users, on the profile and in Edit user; it needs no API change.
- A refused archive target (a user of the file, or not an active user of the file's type) is answered with `400` and `code: "IMPORT_ARCHIVE_TARGET"` next to the message, and the screen recognises it by the code, not by matching the words of the message.
- An .xlsx is refused before ExcelJS loads it when its zip directory states more than 50 MB unpacked or more than 1,000 parts: `400 "The file is too large when unpacked. Split it into smaller files."`; a zip whose directory cannot be read gets the message of a wrong file type. Only the central directory is read, so the check costs about 10 ms (a 1 MB file that honestly unpacks to 1 GB was refused in 11 ms with no change in memory). The check uses the sizes the file states; a file made to lie about them is not stopped by it (JSZip notices after it has unpacked the entry). A preview of a made-up 4.94 MB .xlsx of 9,000 rows (18.1 MB unpacked) raised the RSS of the API process from 344 MB to 501 MB at its highest and took about 0.9 s (measured on 2026-12-31 on the machine of the README of `identity/user-import`).
