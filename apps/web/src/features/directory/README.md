# Web feature: `directory`

All Users table, Add/Edit trainee, teams, full evaluation profile with ten cards, RND feedback.

## Connected to the API

Every screen of this feature reads and writes through the API (`api.ts`, the web app's own `/api` path). Nothing is on a mock any more.

| Screen | Routes |
| --- | --- |
| All Users table, filters, export | `GET /directory/users`, `GET /directory/users/central-rnd-values`, `GET /directory/export/users` |
| Profile page, Edit user, Change billing, feedback | `GET` and `PUT /directory/users/:userId`, `PATCH /directory/users/:userId/billing`, `POST /directory/users/:userId/feedback` |
| Archive and activate, the archive list | `POST /directory/users/:userId/archive`, `POST /directory/users/:userId/activate`, `GET /directory/archive` |
| Add PM, Add user | `POST /auth/accounts/pms`, `/auth/accounts/trainees` |
| Reset password (trainee profile) | `POST /auth/accounts/trainees/:userId/reset-password` |
| Teams tab, Create team, the team box of Add user | `GET` / `POST /directory/teams`, `PATCH` / `DELETE /directory/teams/:id` |
| Own profile and photo (PM and trainee) | `/directory/pm-me`, `/directory/me` |
| Upload users (All Users header, Users tab), the Incomplete mark | `POST /auth/accounts/imports/preview`, `POST /auth/accounts/imports` |

## Upload users (DIR-18, DIR-19, DIR-20; FR-DIR-015 to FR-DIR-019)

The **Upload users** button sits on the All Users header next to Export all user info, on the Users tab only (`components/users-page-actions.tsx`).
It opens one dialog (`components/upload-users-dialog.tsx`) with three steps. The upload is a **monthly sync of one user type** (ADR-0018). The API
owns every rule and checks every row again on save (ADR-0017, ADR-0018); the web only shapes what the PM sees and sends.

| Step | What the PM sees and does | Call |
| --- | --- | --- |
| 1. Choose | A required dropdown **User type of this file** (Central RND first, then Trainee, Industrial Attachment, SBU; nothing is preselected) with the line "Users of this type who are not in the file will be listed, so you can keep or archive them.", then the file box (`.xlsx` or `.csv`), which waits for the type. A file over 5 MB (`USER_IMPORT_MAX_BYTES`) or of another type is refused in the browser, with no call. A waiting text shows while the file is read. The API's message shows if it refuses the file | `POST /auth/accounts/imports/preview` (multipart fields `userType` and `file`) |
| 2. Check | A wide dialog (`size="full"`) with a summary, the unknown and ignored columns and four sections, each with its count in the heading (below) | `GET /directory/teams` (once, for the Teams box) |
| Save | The button says what will happen, for example **Save: add 18, update 40, archive 2**, and the skip counts sit next to it. It is disabled only while a row set to Add has an empty Employee ID, name, email or (for a type other than Central RND) departure date, or while archives are chosen without a note. While saving the dialog cannot be closed. A 400 with rows puts the problems back on the rows (red again) and says nothing was saved; a 400 about an archive target shows its message above "Not in this file"; a 409 or another failure shows the API's message and a button to choose the file again | `POST /auth/accounts/imports` (JSON `rows`, each new row with `decision`, `userType`, and `archive` when someone is chosen) |
| 3. Result | "Added X, updated Y, skipped Z, archived W." and, when the account email failed for some users, a list (Employee ID, name) with the advice to use Reset password for each. Closing the dialog reloads the user list and the Central R&D filter values and shows a toast | |

The four sections of step 2 (`components/upload-users-table.tsx`, `components/upload-users-sections.tsx`):

| Section | Shows | The PM can |
| --- | --- | --- |
| **New users** | One row for each new user. The core columns (Employee ID, name, email, position, attendance mode, user type, onboarding date, departure date) always, and any other column that has a value, a warning or a problem. A **red** cell is an error ("Problem: ..."): it blocks only a row set to Add and is fixed in place (a text box, a date box, a dropdown for Position, Attendance Mode and User Type, a position name box for Other, a multi-select of the workspace's teams; "In the file: ..." when the text could not be read). A **yellow** cell is a warning, or an empty position, attendance mode or onboarding date, and says "Will be: Other (Not set)", "Will be: Physical" or "Will be:" the upload day as DD/MM/YYYY | Choose **Add** or **Skip** for each row (Add by default), **Add all** or **Skip all**; fill a yellow cell or leave it; **Fill all empty** for a column of empty red cells (never overwrites a filled cell; not offered for Employee ID, Email and Teams). A row set to Skip is grey and not checked |
| **Existing users** (closed at first) | For each user: what changes (current value → new value), each warning (for example "Email not changed: used by another account"; a field with a warning is not shown as a change) and "keep current" for an empty cell | Read it. A repeated Employee ID is an error the API gives to an existing user too: it is shown here, and the file must be corrected |
| **Not in this file** | The active users of the chosen type who are missing from the file (Employee ID, name, email, bill type, SBU, non-billed date) | Choose **Keep** or **Archive** for each (Keep by default), **Archive all** or **Keep all**. With at least one Archive: a reason (the Archive user reasons) and a required note, prefilled "Not in the <user type> file uploaded on <DD/MM/YYYY>." (at most `ARCHIVE_NOTE_MAX`, 500 characters). Only these users are sent as `archive.userIds` |
| **Skipped by the system** (closed at first) | The rows the API never saves (no Employee ID, an archived user, an ID used elsewhere) with its reason | Read it |

Every section shows 50 rows at a time with a "Show 50 more" button. A cell loses its red mark in the browser only when it was empty and is now filled; a
changed value stays marked until the API accepts it on save. The upload day is the day in Asia/Dhaka (`uploadDay` in `user-import.ts`), the same day the API
gives a new user as the default onboarding date. The web never shows, stores or logs a password: the API returns none.

Accessibility: every box has a label that names the column and the row; every error and warning is linked to its cell with `aria-describedby` and is
written as text, not only coloured; Add or Skip and Keep or Archive are radio buttons, so the arrow keys move between them.

Rules that need no browser live in `user-import.ts` (which row is in which section, what is red or yellow, what Add or Skip and Keep or Archive change, when
Save is blocked, the words of the Save button, the exact body Save sends, how a 400 goes back onto the rows) and the two calls in `user-import-flow.ts`, tested
in `user-import.test.ts`, `user-import-api.test.ts` (the web tests are in `apps/web/test/features/directory/`); the dialog steps are rendered in `upload-users-dialog.test.tsx` and the button in
`users-page-upload.test.tsx`. The 400 of the save carries a `rows` list at the top level of its body; `request()` keeps it only for a call that asks
(`keepRows` in `lib/api-client.ts`), so no other call changes. The archive reasons are shared with Archive user (`archive-reasons.ts`).

## The Incomplete mark (DIR-01, DIR-02, DIR-03; FR-DIR-019)

A user upload gives a new user a default for an empty or unreadable position (Other, "Not set"), attendance mode (Physical) or onboarding date (the upload day)
and lists those fields in `autoFilledFields`. While that list is not empty the screens mark the user (`incomplete.ts`, `components/incomplete-mark.tsx`):

| Screen | What it shows |
| --- | --- |
| All Users (`components/users-table.tsx`) | A small amber **Incomplete** badge next to the name. Its tooltip, and text for a screen reader, says which fields: "Position, Attendance mode and Onboarding date were filled with a default by an upload." |
| User profile (`pages/UserProfilePage.tsx`) | The same note at the top of the page |
| Edit user (`components/edit-user-dialog.tsx`) | An amber outline on each field of the list (Position, Attendance mode, Onboarding date) and the line "Filled by an upload default. Check it before saving." |

Saving Edit user clears the list on the API side, so after a save the list shows no badge. Activating a user does not clear it. An empty or missing list shows nothing.

## Central R&D details (FR-DIR-010 to FR-DIR-014)

A Central R&D user has seven extra details: Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Yrs of Experience and Note (Employee ID is the
User ID), plus Duration (Days), which nobody types: the API calculates it from the non-billed date to today in Asia/Dhaka and never stores it. The
screens use the names of the PM's file (`CENTRAL_RND_LABEL` in `central-rnd.ts`). The API owns the rules and the limits
(`packages/contracts/src/directory/central-rnd.ts`); the web only shows and sends them.

| Screen | What it does | Routes |
| --- | --- | --- |
| All Users, Resources filter = Central RND (`pages/UsersPage.tsx`, `components/users-table.tsx`) | Shows the ten extra columns (Employee ID, Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Duration (Days), Yrs of Experience, Note, Actions; "Not set" for an empty cell), the Bill Type and SBU filters, and sorting by clicking the Bill Type or SBU heading (ascending, descending, back to the normal order). Leaving the Central RND filter drops these filters and the order. Long Expertise and Note stay on two lines with the full text in the tooltip | `GET /directory/users` (`billType`, `sbu`, `sort`, `dir`), `GET /directory/users/central-rnd-values` |
| Actions menu of a row (`components/row-actions-menu.tsx`) | View profile, Edit (the Edit user dialog), Archive (the Archive dialog), Change billing | |
| Change billing (`components/billing-dialog.tsx`) | A small form: Bill Type and Non-Billed Date. Nothing else changes (Duration (Days) follows the date) | `PATCH /directory/users/:userId/billing` |
| Add user and Edit user (`components/central-rnd-fields.tsx`) | The seven fields show only while Resources is Central RND, all optional; Duration (Days) is not a field. The departure date is optional for Central R&D, with a hint that a user with no departure date is never archived automatically | `POST /auth/accounts/trainees`, `PUT /directory/users/:userId` |
| Profiles (`components/central-rnd-card.tsx`) | A read-only "Central R&D details" card with the seven values and Duration (Days) ("Not set" for an empty value): on the PM's profile page of a Central R&D user, and on the user's own Profile & settings page (the own-profile answer has no resource, so that page reads it from the session) | `GET /directory/users/:userId`, `GET /directory/me` |
| Export all user info (`export-sheet.ts`) | The XLSX always has the eight columns after Tenure (Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Duration (Days), Yrs of Experience, Note). Every cell is a plain string cell saved exactly as written: no apostrophe is added, and a value that starts with `=`, `+`, `-` or `@` is text, not a formula (`exportSheet`) | `GET /directory/export/users` |

Pure helpers (`central-rnd.ts`, `export-sheet.ts`) hold the rules the screens share, so they are tested without a browser
(`central-rnd.test.ts`, `central-rnd-view.test.tsx`, `export-sheet.test.ts`).

## Layout

```
directory/
├── components/        # React components of this feature
├── pages/             # the screens the routes in src/app import
├── api.ts             # calls to the NestJS API, through the web app's own /api path (a rewrite to API_ORIGIN, server side)
├── user-import*.ts    # the rules of the user upload (user-import.ts) and its two calls (user-import-flow.ts)
├── central-rnd.ts     # the Central R&D labels and helpers
└── index.ts           # what pages import from this feature
```

## Rules

- Pages in `src/app/...` stay thin: they import from this folder. Route folders are agreed with the maintainers
  (shell owner).
- No business rules here (permissions, scores, XP, approvals): the API decides, the UI shows.
- Shared types come from `@bs23/contracts`; shared building blocks (buttons, tables, dialogs) from
  `src/components/ui`.
- Never put a secret in a `NEXT_PUBLIC_*` variable.
