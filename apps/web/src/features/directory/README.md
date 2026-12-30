# Web feature: `directory`

**Owner:** E02

All Users table, Add/Edit trainee, teams, full evaluation profile with ten cards, RND feedback.

## Connected to the API so far

| Screen | Routes | Still on the mock |
| --- | --- | --- |
| Add PM, Add user | `POST /auth/accounts/pms`, `/auth/accounts/trainees` | Edit user |
| Reset password (trainee profile) | `POST /auth/accounts/trainees/:userId/reset-password` | |
| Teams tab, Create team, the team box of Add user | `GET` / `POST /directory/teams` | All Users table, profile page, export |

A new account is stored in the database but does not appear in the All Users table until that table is
connected.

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
