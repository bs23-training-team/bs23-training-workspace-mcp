# ADR-0017: A user upload is checked first and saved second, all or nothing

- **Status:** Accepted (E11)
- **Date:** 2026-12-30
- **Related:** SRS FR-DIR-015, FR-DIR-016, FR-DIR-017, FR-AUTH-009; stories DIR-18, DIR-19, AUTH-10; [ADR-0007](0007-database-change-rules.md) (no migration in this change), [ADR-0016](0016-account-mail-through-brevo.md) (the account email)
- **Changed in part by:** [ADR-0018](0018-monthly-user-upload.md) (monthly sync: defaults and warnings instead of required cells, missing users, one migration). The lines it replaces say so below.

## Context

A PM has a spreadsheet of users (for example the Central R&D file) and today adds or edits them one at a time. E11 decided that one file upload shall create the new users and update the existing ones. The PM must see every problem of the file before anything is stored, because a half-saved file is hard to repair: nobody can tell which rows went in.

## Decision

1. **Two routes, two steps.** `POST /auth/accounts/imports/preview` reads the file (.xlsx or .csv, at most 5 MB), matches the columns by heading and answers with every row and every problem; it writes nothing. `POST /auth/accounts/imports` receives the rows as JSON (the browser sends back the rows the PM corrected in the popup) and saves them. Both routes are PM only; the actor and the workspace come from the token, never from the file or the rows.
2. **The server checks again on save.** The save route does not trust the preview. It runs the same checker on the rows it receives, and again inside the transaction after taking the same per-ID advisory lock as Add user (`account-id:<id>`). A row that became invalid in between (a user or an email appeared, a user was archived) stops the save with 409 naming the row. One checker is used by both routes, so the preview and the save can never disagree about a rule.
3. **All or nothing.** *(Which problems are errors is changed by [ADR-0018](0018-monthly-user-upload.md): only a few are, the rest are warnings.)* If any row has a problem the answer is 400 with every problem row and nothing is written. If all rows are fine, all are written in one database transaction (timeout 120 s). A failure in the middle rolls everything back, and the PM gets a fixed message ("The upload could not be saved. Nothing was saved.") that holds no row value.
4. **A row is matched by Employee ID only.** An ID of this workspace updates that user; an unused ID creates a user. We do not match by email or name: those change and repeat, an ID is the key the other screens use. An ID that belongs to a PM or to another workspace is refused with "This ID is already used." and nothing is said about the other account. An archived user is refused until a PM activates them (the departure rules of Activate stay in one place). *(Replaced by [ADR-0018](0018-monthly-user-upload.md), decision 4: such a row is skipped with the reason as a warning, and the rest of the file is saved.)*
5. **The upload never clears or removes.** On an update, an empty cell keeps the saved value; a team in the file is joined (or rejoined when the user had left) but no team is ever left; nobody is archived or deleted by omission from the file *(still true; [ADR-0018](0018-monthly-user-upload.md) lets the PM choose the missing users to archive in the same save)*. A PM who wants to clear a value uses Edit user. This makes a partial file safe to upload (only an ID and the Planned Status, for example). The position Other can be set only when a user is added by hand, because it needs a custom position name.
6. **Passwords are made by the server and only emailed.** Each new user gets a random temporary password generated on the server, hashed before the transaction (hashing is slow, so it stays out of the transaction), stored hashed with "change the password at first sign-in" set, and emailed in the same Add user account email. The password is never returned in an answer, written to a log, put in an error, a notice or an event, and the PM never sees it. Emails are sent after the commit, at most 5 at a time; a failed mail never undoes the save and the answer lists the users whose email was not sent (`emailNotSent`), so the PM can reset their password from the profile.
7. **5 MB, one sheet.** A file is limited to 5 MB (multer for the upload, and 5 MB of JSON on the save route only; every other route keeps its small default). Only the first worksheet is read and the first non-empty row is the headings. There is no limit on the number of rows beyond the size, because the measurements below show it is not the reading that costs time.

## Measured

Measured on 2026-12-30 on one development laptop: Apple M2, 8 cores, 8 GB, macOS 26.0.1, Node v26.13.0, PostgreSQL 18.6 in Docker on the same machine (the local development database in a throwaway workspace, removed afterwards). The files were generated for the measurement from made-up rows (16 columns, a Central R&D row for every tenth row, two teams) and were not kept or committed; the mail transport was a stand-in that delivers instantly, so real mail time is not in the numbers. Times are the HTTP round trip of one request, in milliseconds.

| Rows | File | Size | Preview | Save, all new users | Save, the same IDs again (all updates) |
| --- | --- | --- | --- | --- | --- |
| 1,000 | .xlsx | 68 KB | 131 ms | 9,607 ms | 715 ms (preview 102 ms) |
| 1,000 | .csv | 215 KB | 77 ms | 10,056 ms | not measured |
| 5,000 | .xlsx | 315 KB | 1,058 ms | 53,355 ms | 4,350 ms (preview 529 ms) |
| 5,000 | .csv | 1.06 MB | 213 ms | 53,525 ms | not measured |

Reading and checking are fast (about 1 s for 5,000 rows). Saving updates is fast (under 1 ms a row). **Creating users is slow because every new user needs a password hash:** about 10 ms a user on this machine, which is 53 s for 5,000 new users in one request. The save of 5,000 new users therefore completes, but a gateway or browser that gives up on a request after a shorter time would stop waiting, and the answer (the counts and the users whose email was not sent) would be lost even if the save finished. We did not measure any gateway. The 5 MB limit allows more rows than that, so the PR 2 screen should show a waiting state for a large file, and a later change can move the work to a background job if real files grow that large. We did not change the password hashing cost or the number of hashing threads, because the same hash protects every account.

## Alternatives considered

- **One route that reads the file and saves in one call:** the PM could not fix problems before saving, and a mistake in the file would create users nobody wanted.
- **Keep the file on the server between the two steps:** needs storage and clean-up for a file that holds names and emails; sending the corrected rows back keeps the server stateless.
- **Save the rows that are good and report the rest:** the PM cannot tell which rows were saved after a fix and a second upload, and new users would already have been emailed.
- **Match by email, or by name and email:** an email can change, and two users can share a name; the ID is what every other screen uses.
- **Empty cell clears the value:** an upload of only some columns would then wipe data; clearing stays an explicit action in Edit user.
- **A password in the file, or shown to the PM once:** a spreadsheet of passwords is a secret that is easy to leak; Add user already shows the password to the PM once, but for hundreds of users that is not workable, so the user receives it by email only.
- **One mail per user inside the transaction:** a slow or failing mail provider would hold the transaction open or roll back a save that was correct.

## Consequences

- The upload adds no table and no column (no migration); it uses User, Membership, Credential and the in-app notice table. *(Replaced by [ADR-0018](0018-monthly-user-upload.md): one additive column, `User.autoFilledFields`.)*
- The checker, the save and the preview share one set of rules, so a change to Add user or Edit user rules (for example the departure rules) must be made in the shared code (`departure-rules.ts`, `central-rnd-details.ts`, the Add user constants) and not copied.
- The save of many new users holds a request open for up to a minute (see the table). The rate limit of Add user (60 requests an hour per address) applies to the save route; the preview has none, because it writes nothing.
- A zip file that expands very large is limited only by the 5 MB of the upload, not by its unpacked size.
- The screen is on All Users (PR #76): an "Upload users" button opens a dialog that checks the file, shows only the rows and columns with problems for the PM to fix, saves all rows, and shows the result.
