# Web feature: `directory`

**Owner:** E02

All Users table, Add/Edit trainee, teams, full evaluation profile with ten cards, RND feedback.

## Connected to the API so far

| Screen | Routes | Still on the mock |
| --- | --- | --- |
| Add PM, Add user | `POST /auth/accounts/pms`, `/auth/accounts/trainees` | Edit user |
| Reset password (trainee profile) | `POST /auth/accounts/trainees/:userId/reset-password` | |
| Teams tab, Create team, the team box of Add user | `GET` / `POST /directory/teams` | All Users table, profile page, export |
| Upload users (All Users header, Users tab) | `POST /auth/accounts/imports/preview`, `POST /auth/accounts/imports` | |

A new account is stored in the database but does not appear in the All Users table until that table is
connected.

## Upload users (DIR-18, DIR-19; FR-DIR-015 to FR-DIR-017)

The **Upload users** button sits on the All Users header next to Export all user info, on the Users tab only (`components/users-page-actions.tsx`).
It opens one dialog (`components/upload-users-dialog.tsx`) with three steps. The API owns every rule and checks every row again on save
(ADR-0017); the web only shapes what the PM sees and sends.

| Step | What the PM sees and does | Call |
| --- | --- | --- |
| 1. Choose the file | One file box (`.xlsx` or `.csv`) and one line on the expected headings. A file over 5 MB (`USER_IMPORT_MAX_BYTES`) or of another type is refused in the browser, with no call. A waiting text shows while the file is read. The API's message shows if it refuses the file | `POST /auth/accounts/imports/preview` (multipart field `file`) |
| 2. Check the rows | A wide dialog (`size="full"`). A summary (rows, new users, updates, rows with problems) and the unknown and ignored columns. **Rows with problems**: one table of only the rows with a problem and only the columns that have a problem on at least one row (`components/upload-users-table.tsx`). A red cell shows its problem under the box and is fixed in place: a text box, a date box, a dropdown for Position (Frontend, Backend, Full Stack, QA, Other with a position name box), Attendance Mode and User Type, and a multi-select of the workspace's teams. When the file's text could not be read it shows next to the box ("In the file: ..."). Each column with empty red cells has **Fill all empty**, which never overwrites a filled cell (not offered for Employee ID, Email and Teams, where one value for many rows can only make duplicates). **All rows** is collapsed; it shows New or Update, and for an update the current and the new value ("keeps current" for an empty cell). Both lists show 50 rows and a Show more button. Save is disabled while a required red cell is empty and the page says how many problems are left | `GET /directory/teams` (once, for the Teams box) |
| Save | Sends every row (not only the fixed ones): the values as typed, teams as team IDs, dates as `YYYY-MM-DD`, empty values left out. While saving the dialog cannot be closed and says "Saving N rows. A large file can take up to a minute; keep this page open." A 400 puts the returned problems back on the rows (red again) and says nothing was saved. A 409 or another failure shows the API's message and a button to choose the file again | `POST /auth/accounts/imports` (JSON `{rows}`) |
| 3. Result | "Added X users, updated Y users." and, when the account email failed for some users, a list (Employee ID, name) with the advice to use Reset password for each. Closing the dialog reloads the user list and the Central R&D filter values and shows a toast | |

A cell loses its red mark in the browser only when it was empty and is now filled; a changed value stays marked until the API accepts it on save.
The web never shows, stores or logs a password: the API returns none.

Rules that need no browser live in `user-import.ts` (what is red, what Fill all empty does, when Save is blocked, which rows are sent, how a 400 goes back
onto the rows) and the two calls in `user-import-flow.ts`, tested in `user-import.test.ts`, `user-import-api.test.ts`; the dialog steps are rendered
in `upload-users-dialog.test.tsx` and the button in `users-page-upload.test.tsx`. The 400 of the save carries a `rows` list at the top level of its
body; `request()` keeps it only for a call that asks (`keepRows` in `lib/api-client.ts`), so no other call changes.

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

## Suggested layout

```
directory/
├── components/        # React components of this feature
├── api.ts             # calls to the NestJS API, through the web app's own /api path (a rewrite to API_ORIGIN, server side)
├── fixtures.ts        # fake data to build the UI before the API is ready; delete when connected
└── index.ts           # what pages import from this feature
```

## Rules

- Pages in `src/app/...` stay thin: they import from this folder. Route folders are agreed with E01
  (shell owner).
- No business rules here (permissions, scores, XP, approvals): the API decides, the UI shows.
- Shared types come from `@bs23/contracts`; shared building blocks (buttons, tables, dialogs) from
  `src/components/ui` (E10).
- Never put a secret in a `NEXT_PUBLIC_*` variable.
