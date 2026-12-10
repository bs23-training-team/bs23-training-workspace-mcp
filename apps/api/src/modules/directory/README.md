# API module: `directory`

**Owner:** E02 · **Requirements:** SRS DIR-01–05 · PRD US04–US06

Users, teams, memberships, the user profile, RND feedback versions, the Archive, the header search, the own profile and the kudos
peer list. Shared types: `packages/contracts/src/directory/`.

## Routes

Every route needs a signed-in account (`JwtAuthGuard`) and a role (`RolesGuard`). Identity comes only from `req.user`
(`{ sub, sid, workspaceId, role }`), never from the query or the body. Every PM reads AND changes every user and every team of their own workspace. `User.pmId` only records the PM who created the user,
and `managedByYou` is always `true`. A user or team of another workspace is "not found" (`404`).

| Route | Role | What it does |
|---|---|---|
| `GET /directory/users` | PM | All Users: active users, filters `q` (name or User ID), `position`, `resource`, `skill`, paging. `managedByYou` per row |
| `GET /directory/users/:userId` | PM | Profile and feedback history. Every PM reads the same history and writes feedback |
| `PUT /directory/users/:userId` | PM | Edit user. A new departure date after today brings an archived user back to All Users |
| `POST /directory/users/:userId/feedback` | PM | Saves RND feedback as a new version (old versions are never changed) |
| `GET /directory/archive` | PM | Archived users (`archivedAt` set). `managedByYou` per row |
| `GET /directory/export/users` | PM | Rows for "Export all user info" (the web builds the XLSX) |
| `GET /directory/search?q=` | PM | Header search: name or User ID (never email), active and archived, a few results |
| `GET /directory/skills` | PM | Skill names for the "All skills" filter (reads E03's `Skill` table) |
| `GET /directory/teams` | PM | Every active team of the workspace. `managedByYou` per team |
| `POST /directory/teams` | PM | Creates a team. The caller becomes its PM |
| `PATCH /directory/teams/:id` | PM | Renames a team |
| `DELETE /directory/teams/:id` | PM | Deletes a team |
| `POST /directory/users/:userId/archive` | PM | Archives a user by hand. Body: `reason` and `note` |
| `POST /directory/users/:userId/activate` | PM | Brings an archived user back. Body: `departureDate` when the old one has passed |
| `GET /directory/me` | USER | Own profile |
| `PUT /directory/me` | USER | Changes only the own `name` and `bio` |
| `GET /directory/peers?cursor=&limit=` | USER | Kudos picker: active users of the same workspace with the same `resource` as the caller, without the caller. Only `userId` and `name` |

## Rules

- Business rules live here, not in `apps/web` (SRS: NestJS owns authority).
- Check role, workspace and record access on every route.
- The search text (`q`, header search) finds by name or User ID only, never by email (PRD FR-DIR-02). `%` and `_` are ordinary
  characters in it, not SQL wildcards (real-database test `apps/api/test/directory-search-wildcards.e2e-spec.ts`).
- A user is archived in two ways. The departure-date job of E01 (`identity/lifecycle.ts` and its CLI) archives users whose
  departure date has passed. A PM archives a user by hand with `POST /directory/users/:userId/archive` (a reason and a note
  are required; an archived user cannot sign in, by E01's `isUserInactive`). Both set `archivedAt`; nothing is deleted. A PM brings a user back
  with Edit user or `POST /directory/users/:userId/activate`; a departure date after today is needed when the old one has passed.
- The archive and activate lines are saved in the RND feedback history, starting with `[System] `. All Users and the feedback
  box skip them when they show the latest feedback of the PM.
- Talk to another module only through its exported service or an outbox event, never by writing to its tables.
- Imports between our own files end in `.js` (ESM): `import { DirectoryService } from './directory.service.js';`
- Database models for this module: your section in `apps/api/prisma/schema/` (see its README).
