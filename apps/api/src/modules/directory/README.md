# API module: `directory`

**Requirements:** SRS DIR-01–05 · PRD US04–US06 · FR-DIR-010 to FR-DIR-014 of `docs/srs.md`

Users, teams, memberships, the user profile, RND feedback versions, the Archive, the header search, the own profile and the kudos
peer list. Shared types: `packages/contracts/src/directory/`.

## Routes

Every route needs a signed-in account (`JwtAuthGuard`) and a role (`RolesGuard`). Identity comes only from `req.user`
(`{ sub, sid, workspaceId, role }`), never from the query or the body. Every PM reads AND changes every user and every team of their own workspace. `User.pmId` only records the PM who created the user,
and `managedByYou` is always `true`. A user or team of another workspace is "not found" (`404`).

| Route | Role | What it does |
|---|---|---|
| `GET /directory/users` | PM | All Users: active users, filters `q` (name or User ID), `position`, `resource`, `skill`, Central R&D filters `billType` and `sbu` (exact, upper/lower case ignored, one plain value each), `sort` (`name` default, `billType`, `sbu`) with `dir` (`asc` default, `desc`), paging. Each row has the seven Central R&D details and the calculated `durationDays`. `managedByYou` per row |
| `GET /directory/users/central-rnd-values` | PM | `{ billTypes, sbus }`: the sorted, distinct, non-empty values of the active Central R&D users of the workspace, for the two filters |
| `GET /directory/users/:userId` | PM | Profile and feedback history. Every PM reads the same history and writes feedback |
| `PUT /directory/users/:userId` | PM | Edit user, with the seven Central R&D details (left out = unchanged, `null` or empty = cleared; `durationDays` is never accepted). A new departure date after today brings an archived user back to All Users. A Central R&D user may have no departure date |
| `PATCH /directory/users/:userId/billing` | PM | Change billing: only `billType` and `nonBilledSince` change (both keys are required; `null` clears). Answers the updated profile. `404` for a user of another workspace |
| `POST /directory/users/:userId/feedback` | PM | Saves RND feedback as a new version (old versions are never changed) |
| `GET /directory/archive` | PM | Archived users (`archivedAt` set). `managedByYou` per row |
| `GET /directory/export/users` | PM | Rows for "Export all user info" (the web builds the XLSX) |
| `GET /directory/search?q=` | PM | Header search: name or User ID (never email), active and archived, a few results |
| `GET /directory/skills` | PM | Skill names for the "All skills" filter (reads the assessment module's `Skill` table) |
| `GET /directory/teams` | PM | Every active team of the workspace. `managedByYou` per team |
| `POST /directory/teams` | PM | Creates a team. The caller becomes its PM |
| `PATCH /directory/teams/:id` | PM | Renames a team |
| `DELETE /directory/teams/:id` | PM | Deletes a team |
| `POST /directory/users/:userId/archive` | PM | Archives a user by hand. Body: `reason` and `note` |
| `POST /directory/users/:userId/activate` | PM | Brings an archived user back. Body: `departureDate` when the old one has passed |
| `GET /directory/me` | USER | Own profile, with the own Central R&D details and `durationDays` (read-only for the user) |
| `PUT /directory/me` | USER | Changes only the own `name` and `bio`. The Central R&D details (Planned Status included) are never accepted here |
| `GET /directory/peers?cursor=&limit=` | USER | Kudos picker: active users of the same workspace with the same `resource` as the caller, without the caller. Only `userId` and `name` |

## Rules

- Business rules live here, not in `apps/web` (SRS: NestJS owns authority).
- Check role, workspace and record access on every route.
- The search text (`q`, header search) finds by name or User ID only, never by email (PRD FR-DIR-02). `%` and `_` are ordinary
  characters in it, not SQL wildcards (real-database test `apps/api/test/e2e/directory-search-wildcards.e2e-spec.ts`).
- A user is archived in two ways. The departure-date job of identity (`identity/lifecycle.ts` and its CLI) archives users whose
  departure date has passed. A PM archives a user by hand with `POST /directory/users/:userId/archive` (a reason and a note
  are required; an archived user cannot sign in, by the `isUserInactive`). Both set `archivedAt`; nothing is deleted. A PM brings a user back
  with Edit user or `POST /directory/users/:userId/activate`; a departure date after today is needed when the old one has passed.
- The write of an archive is the plain function `archiveUserInTransaction` in `user-archive-write.ts` (with `checkArchiveInput`). `UserArchiveService`
  calls it for one user by hand, and the user upload of `identity/user-import` calls it with its own transaction client for the users a PM chose
  to archive, so both write the same date and the same history line. Directory keeps the code and its tests (`user-archive-write.spec.ts`); see
  `docs/adr/0018-monthly-user-upload.md`.
- `User.autoFilledFields` lists the fields (`position`, `attendanceMode`, `onboardDate`) that a user upload filled with a default. All Users and the
  profile return it (the web can mark the user "Incomplete"); Edit user (`PUT /directory/users/:userId`) empties it; Activate and Add user do not set it.
- The archive and activate lines are saved in the RND feedback history, starting with `[System] `. All Users and the feedback
  box skip them when they show the latest feedback of the PM.
- Central R&D details (`expertise`, `billType`, `nonBilledSince`, `sbu`, `plannedStatus`, `experience`, `notes` on `User`; the web names them
  Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Yrs of Experience and Note, as the PM's file does): saved as the
  PM writes them (trimmed, empty becomes `null`, no fixed lists) and checked by `identity/central-rnd-details.ts` (limits in
  `packages/contracts/src/directory/central-rnd.ts`). The same file is used by Add user (identity) and Edit user, so both give the
  same messages. Only a PM changes them; `PUT /directory/me` does not read them. `billType` and `sbu` filters escape `%`, `_` and `\`,
  so they match exactly, ignoring upper/lower case. The export rows include them and `durationDays`; the web writes every value as a plain string cell.
- Duration (Days) (`durationDays` on the list, profile, own profile and export rows) is never stored: `durationDaysOf` in
  `identity/central-rnd-details.ts` counts whole days from `nonBilledSince` to today in Asia/Dhaka (`orgToday`). No date gives `null`; a date in
  the future gives `null`; today gives `0`. `centralRndOf` is the one place that adds it, so every route and the export agree. It is not a
  request field: Add user, Edit user, Change billing and `PUT /directory/me` ignore a `durationDays` or old `duration` key.
- Departure date: required for every resource type except `CENTRAL_RND`, whose users may have none. A Central R&D user changed to
  another type needs one (`400`). The nightly job never archives a user with no departure date. An archived user needs a new
  departure date after today to come back, whatever the type.
- Talk to another module only through its exported service, never by writing to its tables.
- Imports between our own files end in `.js` (ESM): `import { DirectoryService } from './directory.service.js';`
- Database models for this module: your section in `apps/api/prisma/schema/` (see its README).
