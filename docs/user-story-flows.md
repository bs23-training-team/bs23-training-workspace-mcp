# User stories and workflows (from the code)

This file is the single source of the pilot's user stories and flow diagrams. The [PRD](prd.md) points here for stories, and the [SRS](srs.md) traces every story ID below to its requirements (section 4.1). A PR that adds, changes or removes behaviour updates the matching story rows and diagram here in the same PR, raises the revision and names the commit it was checked against.

- **Current revision:** 9 (2026-12-31). The history of every revision is in the table below.
- **Commit described:** `44a2076` (branch `develop`, PR #83, the code released as v2.0.0). Revision 9 checked only the rows it lists; every other row was last read in the revision that lists it, most of them in Revision 1.
- **User stories:** 174 (172 Implemented, 2 Disabled), counted from the story rows of this file (section 1 has the count per module).
- **Method:** read-only analysis of the source code with `git`, `ls`, `grep` and file reads. In Revisions 1 and 2 nothing was run: no build, server, test, migration, seed script, database call or external API call. No `.env` file was opened (only `.env.example` files, for variable names). Two small throwaway Python scripts were used only to write and check this one file; no repository file was changed. Revision 2 read the merged code at `a1db948` with `git show` and `git grep`. Revisions 3 to 8 were written together with the code of their PRs (Revision 9 is documents only and re-read the trainee ERP page, see "Read in full or near full"): the changed rows were checked against that diff, and the unit tests, the HTTP end-to-end tests on a local test database and the checks listed in the PR were run (see the SRS, section 4.1, for the test files); Revision 8 changes only the web, so it has no end-to-end test of its own and its screen was also used by hand (see "Not checked").
- **Evidence paths:** `api:` = `apps/api/src/`, `web:` = `apps/web/src/`, `schema:` = `apps/api/prisma/schema/schema.prisma`, `contracts:` = `packages/contracts/src/`. Two shorthands are added so paths stay readable: `m:` = `apps/api/src/modules/` and `f:` = `apps/web/src/features/`. `file:NN` is the line of the route decorator or the statement named in the row.

### Revision history

One row per revision, newest first. A revision re-reads only the stories it lists; "Stories outside this list were not re-read" in a row means that the other stories keep the reading of the earlier revision that lists them. The Date column is the date of the commit that the revision reads (the merge date of its PR); Revision 8 keeps the date 2026-12-30 that this file gave it, the day before its PR was merged.

| Revision | Date | Commit or PR | What changed | Stories changed |
|---|---|---|---|---|
| 9 | 2026-12-31 | `44a2076` (branch `develop`, PR #83, the code released as v2.0.0); the change it records is in PR #79 (`013039e`, merged 2026-12-31) | Documents only (PR #79 had already changed the code). The trainee page ERP (`/trainee/erp`) opens the part named in `?tab=`: `leave`, `erp` or `reconciliation`; no `?tab=`, or a value that is none of the three, opens the leave part. It reads the address with `useSearchParams` inside a Suspense boundary (the rule of the PM page) and follows a change of the address while it is open; before PR #79 it read `window.location`, which still holds the old address when the page is first drawn after a click inside the app, and never looked at it again. The links that use it are the "Leave decided" notice in the bell (`?tab=leave`) and "View Attendance History" on the trainee dashboard (`?tab=erp`). ATT-01 and NTF-06 gained this; ATT-08 now names the three values; the ATT diagram follows. No story was added or removed, so the counts do not change (174 stories, 172 Implemented, 2 Disabled, 17 diagrams). Stories outside this list were not re-read in Revision 9. | ATT-01, ATT-08, NTF-06 |
| 8 | 2026-12-30 | `b5ca6e7` (branch `develop`, the merge commit of PR #77, the monthly user upload API) plus the changes of the PR "feat(directory): add the monthly upload screen and the Incomplete mark" (PR #78, `edd4eef`, merged 2026-12-31) | The screen of the monthly user upload and the Incomplete mark (web only: no API, contract or schema change). On All Users (`/pm/users`, Users tab only) the Upload users dialog has three steps. Step 1: the PM must choose the user type of the file (Central RND first, then Trainee, Industrial Attachment, SBU; no type is preselected and the file box waits for it) and then the file; the type is sent as the multipart field `userType` with the preview and as `userType` with the save. Step 2 has four sections, each with its count in the heading. New users: one row each with Add or Skip (Add by default, Add all and Skip all); a red cell is an error, which blocks only a row set to Add, and is fixed in place as in Revision 6; a yellow cell is a warning, or an empty position, attendance mode or onboarding date, and says the warning text or "Will be: Other (Not set)", "Will be: Physical" or "Will be:" the upload day as DD/MM/YYYY, and the PM may fill it or leave it; a row set to Skip is grey and is not checked. Existing users (closed at first): what changes, current value → new value, each warning, and "keep current" for an empty cell. Not in this file: the active users of the type who are missing from the file, with Keep or Archive each (Keep by default, Archive all and Keep all); with at least one Archive, a reason and a required note, prefilled "Not in the <user type> file uploaded on <DD/MM/YYYY>.", which the PM may change (at most 500 characters). Skipped by the system (closed at first): the rows the API skips, with its reason. Every section shows 50 rows and "Show 50 more". The Save button says what it will do, for example "Save: add 18, update 40, archive 2", with the skip counts next to it; it is disabled only while a row set to Add has an empty Employee ID, name, email or (for a type other than Central RND) departure date, or while archives are chosen without a note. The body carries `decision` on each new row, `userType` and, when someone is chosen, `archive`. A 400 with rows puts the errors back on their rows; a 400 about an archive target shows its message above the section Not in this file; a 409 or another failure shows the API's message. Step 3 says "Added X, updated Y, skipped Z, archived W." and lists the users whose account email was not sent. The Incomplete mark: All Users shows a small amber Incomplete badge next to the name of a user whose `autoFilledFields` is not empty, with the fields in its tooltip; the profile shows the same note at the top; Edit user outlines each such field in amber and says "Filled by an upload default. Check it before saving."; saving Edit user empties the list (the API does it), so the badge is gone afterwards. DIR-18, DIR-19 and DIR-20 changed from "Implemented (API; the screen comes in the next PR)" to Implemented; DIR-01, DIR-02 and DIR-03 gained their web part; the DIR diagram follows; no story was added or removed, so the counts do not change. Stories outside this list were not re-read in Revision 8. | DIR-01, DIR-02, DIR-03, DIR-18, DIR-19, DIR-20 |
| 7 | 2026-12-30 | `ae72406` (branch `develop`, PR #76, the user upload screen) plus the changes of the PR "feat(identity): make the user upload a monthly sync (defaults, warnings, missing users)" (PR #77, `b5ca6e7`) | The user upload becomes a monthly sync of one user type (API only; the screen of PR #76 keeps working and the new screen comes in the next PR). `POST /auth/accounts/imports/preview` takes an optional field `userType` (Trainee, Central RND, Industrial Attachment or SBU) next to the file, and `POST /auth/accounts/imports` an optional `userType`, an optional `decision` (`add` or `skip`) on each row and an optional `archive` (`userIds`, `reason`, `note`). Cells are no longer required: only an Employee ID in the format `BS` and four digits, a name, an email that is valid and unused and, for a new user who is not Central R&D, a departure date block a new row. An empty position, attendance mode or onboarding date gets a default (Other with the position name "Not set", Physical, the upload day) and is written to the new column `User.autoFilledFields`, so a screen can mark the user Incomplete; Edit user empties that list, Activate does not, and a later upload that fills a marked field removes it. Every other problem is a warning (an unreadable value is treated as empty; on an existing user a value that breaks an Edit user rule is not applied, and the warning says so). A row without an Employee ID, an archived user, or an ID used by a PM or another workspace is skipped with the reason as a warning. With a `userType` the preview lists the active users of that type who are missing from the file, and the save can archive the chosen ones in the same all-or-nothing transaction with the same writes as Archive user. The answers only gained fields: `warnings`, `autoFilled`, `skip` and `withWarnings`, `missing`, `skipped`, `archived` and `autoFilledFields` (the list, the profile and the `current` of an update row). DIR-18 and DIR-19 changed to "Implemented (API; the screen comes in the next PR)" for the new behaviour, DIR-01, DIR-02 and DIR-03 gained one clause each, DIR-20 was added, and the DIR diagram and the counts follow (174 stories, 172 Implemented). Stories outside this list were not re-read in Revision 7. | DIR-01, DIR-02, DIR-03, DIR-18, DIR-19; DIR-20 added |
| 6 | 2026-12-30 | `4bd21bb5d3b5a8317ef92b01a035dba645559545` (branch `develop`, PR #75, the user upload API) plus the changes of the PR that adds the user upload screen (PR #76, `ae72406`) | The screen of the user upload (PR "feat(directory): add the user upload screen (check, fix, save)"): on All Users (`/pm/users`, Users tab only) an Upload users button next to Export all user info opens a dialog with three steps. Step 1: the PM chooses an .xlsx or .csv file (the browser refuses a file over 5 MB with "The file is larger than 5 MB." before anything is sent); `POST /auth/accounts/imports/preview` answers and the dialog shows a waiting text meanwhile. Step 2: a summary (rows, new users, updates, rows with problems), the unknown and ignored columns, one table of only the rows with a problem and only the columns with a problem, where every red cell is fixed in place (a text box, a date box, a dropdown for Position, Attendance Mode and User Type, a position name box for Other, and a multi-select of the workspace's teams) and a Fill all empty control per column that never overwrites a filled cell, and a collapsed list of all rows (New or Update badge, current and new value of an update, "keeps current" for an empty cell). A red cell loses its mark in the browser only when it was empty and is now filled; the API still checks every row on save. Save stays disabled while a required red cell is empty and shows how many problems are left. Step 3, after `POST /auth/accounts/imports` answers 201: "Added X users, updated Y users." and, when the account email failed, the list of those users (Employee ID, name) with the advice to use Reset password for each. A 400 puts the returned problems back on the rows ("Nothing was saved."); a 409 or another failure shows the API's message and a button to choose the file again. While saving the dialog cannot be closed. Closing the result reloads All Users and the Central R&D filter values. DIR-18 and DIR-19 changed from "Implemented (API)" to Implemented; the DIR diagram follows; no story was added or removed, so the counts do not change. Stories outside this list were not re-read in Revision 6. | DIR-18, DIR-19 |
| 5 | 2026-12-30 | `c08263c` (branch `develop`, PR #74, Planned Status and Duration (Days)) plus the changes of PR #75 (`4bd21bb`) | The server side of the user upload (the Upload button and the popup came in Revision 6): a PM sends one .xlsx or .csv file; `POST /auth/accounts/imports/preview` reads it, matches the columns by heading and answers with every row and every problem without saving anything (DIR-18); `POST /auth/accounts/imports` checks the corrected rows again and saves all of them in one transaction, creating new users with the Add user account email and updating existing users while empty cells keep their values, or saves nothing if any row still has a problem (DIR-19). DIR-18 and DIR-19 were added; the DIR diagram and the counts follow. No existing story was changed and no story was removed; stories outside this list were not re-read in Revision 5. | DIR-18, DIR-19 (both added) |
| 4 | 2026-12-30 | `51ef559` (branch `develop`, PR #73, the Central R&D details) plus the changes of the PR that adds Planned Status and calculates Duration (Days) (PR #74, `c08263c`) | A follow-up to PR #73, to match the PM's Central R&D file (Employee ID, Employee Name, Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Duration (Days), Yrs of Experience, Note): Planned Status is a new optional text that replaces the stored duration text; Duration (Days) is calculated by the API from the non-billed date to today in Asia/Dhaka and is never stored (the `duration` column is dropped); the table, the forms, the profile cards and the export use the file's column names; and the XLSX export no longer adds a leading apostrophe, because every value is written as a plain string cell. AUTH-10, DIR-03, DIR-10, DIR-15, DIR-16 and DIR-17 were changed; the DIR diagram follows, and no story was added or removed. Stories outside this list were not re-read in Revision 4. | AUTH-10, DIR-03, DIR-10, DIR-15, DIR-16, DIR-17 |
| 3 | 2026-12-30 | `7efb86d5a7b2078ef75cca24d06e1d3b7c0b4bd6` (branch `develop`, PR #71) plus the changes of PR #73 (`51ef559`) | The Central R&D details were added to users (PR "feat(directory): add Central R&D details to users"): seven new fields, the Central R&D view of All Users, Change billing, the optional departure date for Central R&D users, the export columns and the own-profile card. AUTH-10, DIR-03, DIR-10, DIR-12 and SYS-02 were changed and DIR-15, DIR-16 and DIR-17 were added; the DIR diagram and the counts follow. Stories outside this list were not re-read in Revision 3. | AUTH-10, DIR-03, DIR-10, DIR-12, SYS-02; DIR-15, DIR-16, DIR-17 added |
| 2 | 2026-12-26 (PR #69); 2026-12-27 (PR #70) | `a1db94809fe8dd471f19cdac4945df19215db8af` (branch `develop`, `git describe`: `v1.3.0-64-ga1db948`, PR #69) for the stories changed after PR #68 and PR #69, and `7fda0559f7de60deb5e4815d28abcb2568c17aaf` (PR #70) for AUTH-13 and the scheduled jobs (SYS-01, SYS-04) | after PR #68 (leave and retake notices, unused notice types and the Appeal model removed) and PR #69 (four XP rules working, published reports for trainees, dead tables and routes removed), the 11 Partial stories and NTF-06 were re-read at `a1db948`: AUTH-15, SKILL-15, XP-06, RPT-04 and RPT-05 are now Implemented; NTF-06 is Implemented; SPR-07, DSH-04 and DSH-05 were removed with the parts they described; AUTH-13 stays Partial; AUTH-05 and CRS-04 are Implemented because the maintainers confirmed the deployed mail and YouTube settings on 2026-12-26 (not read from code); XP-15, XP-16, XP-17 and RPT-07 were added for the new behaviour. PR #70 then moved the sign-in rate-limit counters into the database, so AUTH-13 is Implemented (the maintainers decided the temporary per-account throttle is enough; there is no account lockout), and SYS-04 was added for the new nightly cleanup of those counters. Stories outside this list were not re-read. | AUTH-15, SKILL-15, XP-06, RPT-04, RPT-05, NTF-06 (now Implemented); AUTH-05, CRS-04 (Implemented); AUTH-13 (Partial at `a1db948`, Implemented after PR #70); SPR-07, DSH-04, DSH-05 (removed); XP-15, XP-16, XP-17, RPT-07, SYS-04 (added); SYS-01 |
| 1 | 2026-12-26 (date of the commit) | `b4e91401bf46016548a9d13d07e48c6ea5ff8667` (`v1.3.0-62-gb4e9140`, PR #67) | The first analysis of every story. Every story that no later revision lists is from this analysis. | All stories of that time |

## 1. Summary

- **Actors:** 6 (Anyone not signed in, Trainee, PM, System (scheduled jobs and request handling in the API process), External Claude agent (connects with a PM's MCP token), Operator (command line)).
  Sub-types: Trainee has four kinds set by `User.resource` (`TRAINEE`, `CENTRAL_RND`, `INDUSTRIAL_ATTACHMENT`, `SBU`) and two attendance modes (`PHYSICAL`, `ONLINE`) (`m:identity/account-provisioning.service.ts`, `schema:`). The code has one PM role and no PM sub-types.
- **Modules documented:** 16 story groups (AUTH 16, DIR 20, SKILL 21, CRS 10, LRN 8, PCK 12, SPR 11, ATT 12, XP 17, ENG 11, RPT 7, POL 6, DSH 3, NTF 6, AIQ 10, SYS 4).
- **User stories:** 174 total. By status: Implemented 172, Partial 0, Disabled 2, Unverified 0.
- **Diagrams:** 17 Mermaid (1 overall journey and 16 module).
- **AI steps:** 8 (all are tasks for an external Claude agent through the MCP queue; the API itself calls no AI provider).

Status words used in every story table. **Implemented**: the route, page or job exists and the code path runs to its end. **Partial**: it works, but a part is missing, never used, or always empty (the reason is in brackets). **Disabled**: the code exists but is switched off, is a stub, or nothing can start it (reason in brackets). **Unverified**: I could not confirm it from the code alone (what is unknown is in brackets).

Key facts that shape every diagram:

1. There are two login roles, `PM` (table `Pm`, id such as `BS0001`, signs in with email) and `USER` (table `User`, signs in with the user id; the web calls this person a trainee). Every route checks the role in `@Roles(...)` or inline (`m:identity/guards/roles.guard.ts`).
2. Data is scoped by workspace, not by PM. Every PM manages every user of their own workspace; `User.pmId` only records who created the user, and `managedByYou` is always true (`m:directory/`, `m:attendance/meetings/meetings.service.ts:26-33`).
3. The web app has no mock data at runtime. All screens call the real API through `web:lib/api-client.ts`. Old README files still describe `fixtures.ts` (see 4.17 and section 8).
4. "AI" means a task queue. The API stores a task, an external Claude agent (using a PM's MCP token) claims it, reads the context and saves the result; the API validates the result. If no agent is connected the tasks stay `QUEUED` (`m:ai-tasks/ai-task.service.ts`, `m:mcp/mcp.server.ts:88-164`).
5. Written but never consumed or never scheduled: the ERP attendance sync (only runs at development start, no cron, no route). PR #69 removed the other dead parts: the outbox, the `DsMeeting` banner, the dashboard exam counts that read `QuestionSet` and `Attempt`, the report PDF record and `Course.isApproved`; the five XP rule fields that were stored but unused now change behaviour. Details are in section 8.
6. Email is sent only for account messages (credentials and password reset) and only when the mail provider is `brevo`; everything else reaches people as in-app notices (`m:identity/mail.service.ts`, `m:notifications/`).

## 2. Overall journey of a Trainee

```mermaid
flowchart TD
  subgraph PM["PM"]
    P1["Creates trainee account"]
    P2["Sets duration and marks for Skill Assessment"]
    P3["Assigns suggested or generated course"]
    P4["Reviews XP events and course final marks"]
    P5["Creates Progress Check"]
  end
  subgraph T["Trainee"]
    T1["Signs in with temporary password"]
    T2{"Must change password?"}
    T3["Changes password"]
    T4["Submits About you form"]
    T5["Takes Skill Assessment"]
    T6["Reads roadmap and completes lessons"]
    T7["Submits daily sprint"]
    T8["Takes course final or Progress Check"]
    T9["Sees XP, badges, leaderboard"]
  end
  subgraph SYS["System / API"]
    S1["Gates trainee until first assessment is submitted"]
    S2["Grades and builds skill analysis"]
    S3["Awards XP at once"]
    S4["Opens course final when all lessons done"]
  end
  subgraph AG["External Claude agent"]
    A1(["AI: writes questions, grades, suggests courses, writes lessons"])
  end
  P1 --> T1
  T1 --> T2
  T2 -->|"yes"| T3
  T2 -->|"no"| S1
  T3 --> S1
  S1 --> T4
  T4 --> P2
  P2 --> A1
  A1 --> T5
  T5 --> S2
  S2 --> A1
  A1 --> P3
  P3 --> T6
  T6 --> S3
  T6 --> S4
  S4 --> T8
  T7 --> S3
  T8 --> P4
  P5 --> T8
  P4 --> S3
  S3 --> T9
  T9 --> T7
```

Notes: The trainee is held on `/trainee/onboarding` until the first (version 1) assessment is `SUBMITTED` (`web:features/shell/components/app-shell.tsx:126-131`). The PM must set duration and marks before questions are prepared (`m:assessment/assessment.service.ts:166-200`). XP for sprint, course final and streak milestones is `AWARDED` at once; module XP is `AWARDED` at once unless it would pass the daily cap, and then it waits as `PENDING` like kudos XP (`m:growth-core/xp/reward.service.ts`). A trainee with a temporary password is sent to `/change-password` first (`web:features/auth/api.ts:109`). Steps run in a different order for some trainees, for example a PM can assign a course before the first assessment is graded; the diagram shows the usual path.

## 3. Actors and modules

**Apps and packages.** `apps/api` is a NestJS 12 ESM API with Prisma 7 on PostgreSQL (`apps/api/package.json`); `apps/web` is a Next.js 16 and React 19 app that calls the API through a same-origin `/api/*` rewrite (`apps/web/next.config.ts`, `web:lib/api-client.ts`); `packages/contracts` (`@bs23/contracts`) holds shared types and constants. `infra/docker-compose.yml` starts PostgreSQL 18 (Redis was removed on 2026-12-31; no code ever read it). `load-tests/k6/` holds load-test scripts. CI is in `.github/workflows/ci.yml` (jobs: migration guard, secret scan, lint, typecheck, test, migrate, seed, API e2e, build, smoke, dead-code check).

**Registered backend modules** (`api:app.module.ts:26-53`): Config (global), Prisma, Health, AiAssessment, Assessment, Attendance, Course, Dashboard, Directory, Engagement, GrowthCore, Identity, Learning, McpTokens, AiTasks, Mcp, Notifications, Policy, Reports, Sprint, ScheduledJobs (the Outbox module was removed by PR #69). **Not registered in `app.module.ts`:** `m:attendance/erp/erp.module.ts` and `m:engagement/kudos/kudos-query.module.ts`; both are imported by other modules, so they are in use. Every folder under `api:modules/` is registered.

**Frontend routes counted by role** (`web:app/`, 38 pages): public 6 (`/`, `/login`, `/forgot-password`, `/reset-password`, `/change-password`, `/privacy`; `/change-password` needs a session); PM 18 (`/pm/dashboard`, `/pm/users`, `/pm/archive`, `/pm/trainees/[id]`, `/pm/daily-sprints`, `/pm/courses`, `/pm/courses/[courseId]`, `…/modules/[moduleId]`, `…/lessons/[lessonId]`, `/pm/reports`, `/pm/assessment`, `/pm/assessment/intakes/[id]`, `/pm/final-assessment`, `/pm/attendance`, `/pm/gamification`, `/pm/policy`, `/pm/ai-tasks`, `/pm/settings`); Trainee 14 (`/trainee/dashboard`, `/skill-analysis`, `/reports`, `/erp`, `/daily-sprint`, `/roadmap`, `/roadmap/[courseId]`, `…/modules/[moduleId]`, `…/lessons/[lessonId]`, `/gamification`, `/final-assessment`, `/policy`, `/profile`, `/onboarding`). There is no `middleware.ts`; route protection is client side in `web:features/shell/components/app-shell.tsx:126-131`, and the API checks the role on every call.

**Background and scheduled work found**

| Work | Where | How it starts | Evidence |
|---|---|---|---|
| Assessment deadline sweep (auto-submit overdue skill assessments) | `m:assessment/expertise-submission.job.ts` | Cron `ASSESSMENT_SWEEP_CRON`, default `*/10 * * * *` (server timezone), registered when the API starts unless `SCHEDULED_JOBS=off` | `api:scheduler/scheduled-jobs.service.ts:47,51` |
| Archive departed users | `m:identity/account-lifecycle.service.ts:17` | Cron `ARCHIVE_DEPARTED_CRON`, default `5 0 * * *` Asia/Dhaka | `api:scheduler/scheduled-jobs.service.ts:52` |
| Sign-in rate-limit cleanup | `m:identity/rate-limit.ts` (`AuthRateLimitStore.deleteExpired`) | Cron `RATE_LIMIT_CLEANUP_CRON`, default `20 0 * * *` Asia/Dhaka | `api:scheduler/scheduled-jobs.service.ts:66`, `api:scheduler/scheduled-jobs.config.ts:47-50` |
| Nightly streak and badge check, and on Mondays the engagement drop alert | `m:growth-core/triggers/` (`GrowthTriggersService.nightly`), `m:growth-core/alerts/engagement-drop-alert.service.ts:42` | Cron `NIGHTLY_GROWTH_CRON`, default `10 0 * * *` Asia/Dhaka; the weekly alert is called from the nightly run (`m:growth-core/triggers/growth-triggers.service.ts:114`) | `api:scheduler/scheduled-jobs.service.ts:53` |
| ERP attendance sync | `m:attendance/sync/erp-sync.service.ts:30` | Only `AttendanceDevBootstrap.onApplicationBootstrap` (development, dummy ERP). No cron, no route. Nothing calls it in production. | `m:attendance/sync/dev-bootstrap.service.ts` |
| Outbox events | removed by PR #69 | The `OutboxEvent` table, its writes and the empty outbox module were dropped; account events now write only the bell notice (`m:identity/account-notices.ts:22`) | migration `20261226145800_finish_partial_stories`; section 8, search 1 |
| Email to people (credentials, reset link, PM reset notice) | `m:identity/mail.service.ts:135-148` | Called from account creation, PM password reset and forgot-password. Only provider `brevo` delivers (`https://api.brevo.com/v3/smtp/email`, l.63); `console` prints, `disabled` drops. | `m:identity/account-provisioning.service.ts:305,485,599-608`, `m:identity/identity.service.ts` (sendResetMail) |
| In-app notices | `m:notifications/` (`notifyPm`, `notifyAllPms`, `notifyUser`) | Called by services in the same request as the event | section 4.14 |
| AI task queue (8 task kinds) | `m:ai-tasks/`, `m:mcp/mcp.server.ts` | A PM or trainee action enqueues a task; an external agent polls `/mcp` | section 5 |
| Operator CLI: first PM | `m:identity/cli/provision-initial-pm.ts` | Run by hand with `PROVISION_*` variables and `--yes`; refuses once any PM exists | section 4.1 |
| Seed scripts | `apps/api/prisma/seed/seed.ts`, `seed-perf.ts` | Run by hand (`pnpm db:seed`, `pnpm db:seed:perf`) | `apps/api/prisma.config.ts` |
| Lease and "agent silent" checks | `m:ai-tasks/ai-task.service.ts:19,21` | Computed on read; no job | `m:ai-tasks/ai-task-pm.service.ts:56,99` |

Outgoing message channels: email through Brevo (account and reset messages only; provider chosen by `MAIL_PROVIDER`, `console` in non-production by default, `disabled` unless set in production; E11 confirmed on 2026-12-26 that the deployed pilot sends through Brevo); in-app bell notices stored in the `Notification` table. No SMS, push or chat webhook was found.

## 4. Modules, stories and diagrams

### 4.1 AUTH: Sign-in, accounts and passwords (backend `identity`, frontend `auth`)

Context: backend `api:modules/identity` (controller `m:identity/identity.controller.ts`, class route `auth`, l.57); frontend `f:auth`, `f:directory` (Add PM, Add user, Reset password); roles `PM`, `USER`, public.

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| AUTH-01 | Anyone | As a user, I want to sign in with my user id or email and my password (and stay signed in for 30 days if I choose), so that I can reach my own pages | `/login` | `POST /auth/login` | No | Implemented | `m:identity/identity.controller.ts:69`, `f:auth/api.ts:96`, `m:identity/identity.service.ts:44-50` |
| AUTH-02 | Anyone | As a signed-in user, I want my session renewed automatically, so that a 15 minute access token does not log me out | none (automatic) | `POST /auth/refresh` | No | Implemented | `m:identity/identity.controller.ts:82`, `web:lib/api-client.ts:142` |
| AUTH-03 | Anyone | As a signed-in user, I want to sign out, so that my session ends | any signed-in page | `POST /auth/logout` | No | Implemented | `m:identity/identity.controller.ts:180`, `f:auth/api.ts:118` |
| AUTH-04 | Anyone | As a signed-in user, I want the app to know who I am on every page load, so that I land on my own home | any page | `GET /auth/me` | No | Implemented | `m:identity/identity.controller.ts:189`, `f:auth/api.ts:87`, `f:auth/api.ts:109` |
| AUTH-05 | Anyone | As a user who forgot the password, I want a reset link sent by email, so that I can set a new password | `/forgot-password` | `POST /auth/password/forgot` | No | Implemented [mail is sent when `MAIL_PROVIDER=brevo` and `BREVO_API_KEY`, `MAIL_FROM`, `WEB_APP_URL` are set; E11 confirmed the deployed values on 2026-12-26 (not read from code)] | `m:identity/identity.controller.ts:129`, `f:auth/api.ts:227`, `m:identity/mail-config.ts`, `f:auth/README.md:20` |
| AUTH-06 | Anyone | As a user with a reset link, I want to set a new password (link valid 30 minutes, one use), so that I can sign in again | `/reset-password` | `POST /auth/password/reset` | No | Implemented | `m:identity/identity.controller.ts:137`, `m:identity/identity.service.ts:52,732,782`, `f:auth/api.ts:237` |
| AUTH-07 | Anyone | As a signed-in user, I want to change my password (all other sessions end), so that I can keep my account safe | `/change-password` | `POST /auth/password/change` | No | Implemented | `m:identity/identity.controller.ts:197`, `f:auth/api.ts:248` |
| AUTH-08 | Anyone | As a user with a temporary password, I want to be sent to change it first, so that nobody keeps a password a PM chose | `/change-password` (redirect) | `GET /auth/me`, `POST /auth/password/change` | No | Implemented | `m:identity/decorators/access.decorators.ts:11`, `f:shell/components/app-shell.tsx:126-131` |
| AUTH-09 | PM | As a PM, I want to create another PM account, so that a colleague can manage the workspace | `/pm/dashboard` (Add PM dialog) | `POST /auth/accounts/pms` | No | Implemented | `m:identity/identity.controller.ts:149`, `m:identity/account-provisioning.service.ts:235`, `f:directory/api.ts:38`, `f:dashboard/pages/PmDashboardPage.tsx:50` |
| AUTH-10 | PM | As a PM, I want to create a trainee account and see the temporary password once (and have it emailed if mail is on), so that the trainee can sign in; for a Central R&D user the departure date is optional and the seven Central R&D details (Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Yrs of Experience, Note) can be filled in, all optional; Duration (Days) is never typed, the API calculates it | `/pm/dashboard` (Add user dialog) | `POST /auth/accounts/trainees` | No | Implemented | `m:identity/identity.controller.ts:157`, `m:identity/account-provisioning.service.ts:339,402`, `m:identity/dto/create-trainee.dto.ts`, `m:identity/central-rnd-details.ts`, `f:directory/api.ts:63`, `f:directory/components/trainee-form.tsx`, `f:dashboard/pages/PmDashboardPage.tsx:49` |
| AUTH-11 | PM | As a PM, I want to give a trainee a new temporary password, so that a locked-out trainee can sign in | `/pm/trainees/[id]` | `POST /auth/accounts/trainees/:userId/reset-password` | No | Implemented | `m:identity/identity.controller.ts:166`, `m:identity/account-provisioning.service.ts:529`, `f:directory/api.ts:144`, `f:directory/pages/UserProfilePage.tsx:181` |
| AUTH-12 | Operator | As an operator, I want to create the very first PM and workspace from the command line, so that a new installation can be used | none (CLI) | none | No | Implemented | `m:identity/cli/provision-initial-pm.ts` |
| AUTH-13 | System | As the system, I want to limit repeated login, reset, refresh and account-creation calls with counters kept in the database (shared by every API instance and kept across restarts), so that guessing passwords is slow | none (every request) | `POST /auth/login`, `/auth/refresh`, `/auth/password/forgot`, `/auth/password/reset`, `/auth/accounts/*` | No | Implemented [counters live in the `AuthRateLimitBucket` table, one atomic `INSERT … ON CONFLICT` per hit, the key is an unsalted SHA-256 hash; the same identifier is stopped for 15 minutes after 10 login attempts, which was accepted instead of an account lockout; a database outage makes these routes fail] | `m:identity/rate-limit.ts:46-56,142`, `m:identity/guards/rate-limit.guard.ts:40,68`, migration `20261227094912_auth_rate_limit_bucket` |
| AUTH-14 | System | As the system, I want to refuse tokens of archived or departed users and of ended sessions, so that removed people lose access at once | none (every request) | all guarded routes | No | Implemented | `m:identity/guards/jwt-auth.guard.ts` |
| AUTH-15 | System | As the system, I want to write an in-app notice for each account event (account created, password changed or reset) in the same transaction, so that people are told | none | none | No | Implemented | `m:identity/account-notices.ts:22,35` |
| AUTH-16 | Anyone | As a visitor, I want to read the privacy notice, so that I know how my data is used | `/privacy` | none | No | Implemented | `web:app/privacy/page.tsx`, `f:privacy/` |

```mermaid
flowchart TD
  subgraph AN["Anyone"]
    A1["Opens login page"]
    A2["Sends ID or email and password"]
    A3["Asks for reset link"]
    A4["Opens link and sends new password"]
  end
  subgraph PM["PM"]
    P1["Creates PM or trainee account"]
    P2["Sees temporary password once"]
    P3["Gives trainee a new temporary password"]
  end
  subgraph SYS["System / API"]
    S1{"Within rate limit?"}
    S2{"Password correct?"}
    S3{"Account active?"}
    S4{"Temporary password?"}
    S5["Creates session and cookies"]
    S6["Answers the same for any email"]
    S7["Stores hashed reset token for 30 min"]
    S8["Ends other sessions and sets password"]
    S9["Writes bell notice"]
    S10["Sends credentials mail if mail is on"]
  end
  X1["429 too many attempts"]
  X2["401 wrong ID or password"]
  X3["401 account inactive"]
  X4["Redirect to change password"]
  X5["Opens own home page"]
  A1 --> A2
  A2 --> S1
  S1 -->|"no"| X1
  S1 -->|"yes"| S2
  S2 -->|"no"| X2
  S2 -->|"yes"| S3
  S3 -->|"no"| X3
  S3 -->|"yes"| S4
  S4 -->|"yes"| X4
  S4 -->|"no"| S5
  S5 --> X5
  X4 --> S8
  A3 --> S6
  S6 --> S7
  S7 --> A4
  A4 --> S8
  P1 --> S9
  S9 --> S10
  S10 --> P2
  P3 --> P2
  S8 --> S9
```

Notes: Login always checks the password against a dummy hash for an unknown id, so the answer does not reveal which ids exist (`m:identity/identity.service.ts`). The forgot-password answer is the same for any email; the raw token is returned in the response only when `IDENTITY_EXPOSE_DEV_TOKENS=true` outside production (`f:auth/api.ts:227` handles an optional `resetToken`). Password length is 8 to 128; a generated temporary password has 14 characters (`m:identity/provisioning.ts:44-70`). A trainee's temporary password is shown once in the web and, when mail is on, also sent by `account-created-mail.ts`.

### 4.2 DIR: Users, teams and profiles (backend `directory`, frontend `directory`)

Context: backend `m:directory` (14 controllers, all routes listed below; the Central R&D routes sit in `directory.controller.ts` and `user-edit.controller.ts`); the two upload routes (DIR-18, DIR-19, DIR-20) sit in the identity module next to Add user, in `m:identity/user-import/` (its archive write is the plain function `m:directory/user-archive-write.ts`, shared with Archive user); frontend `f:directory` (the Upload users dialog of DIR-18, DIR-19 and DIR-20 is `f:directory/components/upload-users-dialog.tsx`, with its tables in `upload-users-table.tsx` and `upload-users-sections.tsx` and its rules in `f:directory/user-import.ts`; the Incomplete mark of DIR-01, DIR-02 and DIR-03 is `f:directory/components/incomplete-mark.tsx` and `f:directory/incomplete.ts`); PM manages everyone in the workspace, a trainee manages only their own profile.

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| DIR-01 | PM | As a PM, I want to list and filter all active users (page size 5 by default, at most 50; each user says which fields a user upload filled with a default, `autoFilledFields`, and the table shows a small amber Incomplete badge next to the name while that list is not empty), so that I can find a trainee | `/pm/users` | `GET /directory/users` | No | Implemented | `m:directory/directory.controller.ts:22`, `f:directory/components/users-table.tsx`, `f:directory/components/incomplete-mark.tsx`, `f:directory/incomplete.ts` |
| DIR-02 | PM | As a PM, I want to open one user's profile (including the fields a user upload filled with a default, which the page names in a note at the top), so that I can see their details, learning and skills | `/pm/trainees/[id]` | `GET /directory/users/:userId`, `GET /learning/users/:userId/roadmap`, `GET /assessment/users/:userId/skill-profile` | No | Implemented | `m:directory/user-profile.controller.ts:16`, `f:directory/components/user-learning.tsx:25`, `f:directory/profile-parts-api.ts:13`, `f:directory/pages/UserProfilePage.tsx` (`IncompleteNote`), `f:directory/components/incomplete-mark.tsx` |
| DIR-03 | PM | As a PM, I want to edit a user (name, position, teams, dates, resource and, for a Central R&D user, the seven Central R&D details including Planned Status; a Central R&D user may have no departure date; saving empties the list of fields a user upload filled with a default, because the PM has now checked the user; Edit user outlines each such field in amber and says "Filled by an upload default. Check it before saving."), so that records stay right | `/pm/trainees/[id]`, `/pm/users` (Actions, Edit) | `PUT /directory/users/:userId` | No | Implemented | `m:directory/user-edit.controller.ts:27`, `m:directory/user-edit.service.ts:38,71-90`, `f:directory/components/edit-user-dialog.tsx` (`DefaultNote`), `f:directory/incomplete.ts` (`DEFAULT_FIELD_NOTE`) |
| DIR-04 | PM | As a PM, I want to archive a user with a reason and note, so that a departed trainee is removed from active lists | `/pm/trainees/[id]` | `POST /directory/users/:userId/archive` | No | Implemented | `m:directory/user-archive.controller.ts:16` |
| DIR-05 | PM | As a PM, I want to see the archive, so that I can review past users | `/pm/archive` | `GET /directory/archive` | No | Implemented | `m:directory/archive.controller.ts:16`, `f:directory/api.ts:163` |
| DIR-06 | PM | As a PM, I want to reactivate an archived user (a new departure date after today is required), so that a returning trainee can work again | `/pm/archive` | `POST /directory/users/:userId/activate` | No | Implemented | `m:directory/user-activate.controller.ts:16` |
| DIR-07 | PM | As a PM, I want to create, rename and delete teams (name up to 100 characters, 409 when duplicate or linked), so that trainees can be grouped | `/pm/users` | `GET`, `POST /directory/teams`, `PATCH`, `DELETE /directory/teams/:id` | No | Implemented | `m:directory/teams.controller.ts:16,21,27,33`, `f:directory/api.ts:87,94` |
| DIR-08 | PM | As a PM, I want to write feedback on a trainee (versioned, up to 5000 characters), so that there is a record of guidance | `/pm/trainees/[id]` | `POST /directory/users/:userId/feedback` | No | Implemented | `m:directory/feedback.controller.ts:16` |
| DIR-09 | PM | As a PM, I want to search users by name or user id (never by email), so that I can jump to a person (active and archived users) | PM header search | `GET /directory/search` | No | Implemented | `m:directory/search.controller.ts:16`, `f:directory/api.ts:167`, `f:directory/components/pm-search.tsx` |
| DIR-10 | PM | As a PM, I want to export the user list to a spreadsheet that always has the Central R&D columns (Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Duration (Days), Yrs of Experience, Note) and writes every value as a plain string cell, exactly as saved with no apostrophe added, so that a value that starts with `=`, `+`, `-` or `@` stays text | `/pm/users` | `GET /directory/export/users` | No | Implemented | `m:directory/export.controller.ts:16`, `m:directory/export.service.ts`, `f:directory/api.ts:223`, `f:directory/export-sheet.ts`, `f:directory/pages/UsersPage.tsx` |
| DIR-11 | PM | As a PM, I want the skills list for filters and edits, so that I can pick known skills | `/pm/users` | `GET /directory/skills` | No | Implemented | `m:directory/skills.controller.ts:16`, `f:directory/api.ts:121`, `f:directory/pages/UsersPage.tsx:60` |
| DIR-12 | Trainee | As a trainee, I want to edit my own name, bio and photo (JPG, PNG or WebP up to 60 KB), so that my profile is mine (the Central R&D details are not editable here; see DIR-17) | `/trainee/profile` | `GET`, `PUT /directory/me`, `PUT`, `DELETE /directory/me/photo` | No | Implemented | `m:directory/my-directory.controller.ts:16,21,30,35`, `f:directory/api.ts:192-206`, `m:directory/photo-data-url.ts:7` |
| DIR-13 | PM | As a PM, I want to edit my own name, bio and photo, so that my profile is mine | `/pm/settings` | `GET`, `PUT /directory/pm-me`, `PUT`, `DELETE /directory/pm-me/photo` | No | Implemented | `m:directory/my-pm-profile.controller.ts:16,21,30,35`, `f:directory/api.ts:173-187` |
| DIR-14 | Trainee | As a trainee, I want a list of peers of my own resource type, so that I can pick someone to thank | `/trainee/gamification` | `GET /directory/peers` | No | Implemented | `m:directory/peers.controller.ts:18`, `f:engagement/api.ts:155` |
| DIR-15 | PM | As a PM, I want All Users, when the Resources filter is Central RND, to show Employee ID, Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Duration (Days) (calculated, never stored), Yrs of Experience, Note and Actions, with Bill Type and SBU filters (offered from the values in use) and sorting by Bill Type or SBU (empty values last), so that I can see and find Central R&D users | `/pm/users` | `GET /directory/users` (`billType`, `sbu`, `sort`, `dir`), `GET /directory/users/central-rnd-values` | No | Implemented | `m:directory/directory.controller.ts:25,58`, `m:directory/directory.service.ts:30,111,128`, `f:directory/pages/UsersPage.tsx:153`, `f:directory/components/users-table.tsx:49,71`, `f:directory/central-rnd.ts` |
| DIR-16 | PM | As a PM, I want to change the Bill Type and the Non-Billed Date of a Central R&D user from the Actions menu (next to View profile, Edit and Archive), so that billing stays current without opening the whole edit form | `/pm/users` (Actions, Change billing) | `PATCH /directory/users/:userId/billing` | No | Implemented | `m:directory/user-edit.controller.ts:53`, `m:directory/user-edit.service.ts:163`, `f:directory/api.ts:149`, `f:directory/components/billing-dialog.tsx:38`, `f:directory/components/row-actions-menu.tsx` |
| DIR-17 | Trainee | As a Central R&D user, I want to read my own Central R&D details, with Duration (Days), but not change them, so that I know what my PM has recorded | `/trainee/profile` | `GET /directory/me` | No | Implemented | `m:directory/my-directory.service.ts`, `m:directory/my-directory.controller.ts:16,21`, `f:shell/pages/ProfilePage.tsx:115`, `f:directory/components/central-rnd-card.tsx` |
| DIR-18 | PM | As a PM, I want to upload one .xlsx or .csv file of users (up to 5 MB, the first sheet, the first non-empty row as the headings), optionally for one user type, and see every row with its problems (the few that block a new user) and its warnings (everything else), the defaults a new user will get, and which rows are skipped, before anything is saved, so that I can fix the whole file in one go | `/pm/users` (Upload users, next to Export all user info; Users tab only). Step 1 chooses the user type (required), then the file; step 2 shows New users, Existing users, Not in this file and Skipped by the system | `POST /auth/accounts/imports/preview` (multipart field `file` and optional field `userType`, answer 200: `columns`, `rows` with `action` create, update or skip, `errors`, `warnings`, `autoFilled`, `summary`, and `missing` when `userType` is given) | No | Implemented | `m:identity/user-import/user-import.controller.ts:64`, `m:identity/user-import/user-import.service.ts:87`, `m:identity/user-import/file-reader.ts`, `m:identity/user-import/row-checker.ts:222`, `m:identity/user-import/columns.ts`, `m:identity/user-import/values.ts`, `m:identity/user-import/save-import.dto.ts` (`PreviewImportDto`), `contracts:identity/user-import.ts`, `contracts:directory/auto-filled.ts`, and for the screen: `f:directory/components/users-page-actions.tsx:10`, `f:directory/pages/UsersPage.tsx:176,267`, `f:directory/components/upload-users-dialog.tsx` (`ChooseStep`, `CheckStep`, `UploadUsersView`), `f:directory/components/upload-users-table.tsx` (`NewUsersTable`, `Cell`, `ShowMore`), `f:directory/components/upload-users-sections.tsx` (`ExistingSection`, `SkippedSection`), `f:directory/user-import-flow.ts` (`checkFile`), `f:directory/user-import.ts`, `f:directory/api.ts` (`previewUserImport`) |
| DIR-19 | PM | As a PM, I want to send the rows back and have every row saved at once (new users created with defaults for empty cells, marked in `autoFilledFields`, and emailed their temporary password; existing users updated, an empty cell keeping the saved value and a value that breaks an Edit user rule not applied; a row I mark `skip` left out), or nothing saved if any new row still has an error, so that a half-finished upload never happens | `/pm/users` (Upload users: the Add or Skip choice of each new user and the Save button, whose text says what will happen, for example "Save: add 18, update 40, archive 2") | `POST /auth/accounts/imports` (JSON `rows`, optional `userType`, optional `decision` on a row, optional `archive`; answer 201 `created`, `updated`, `skipped`, `archived`, `emailNotSent`) | No | Implemented | `m:identity/user-import/user-import.controller.ts:77`, `m:identity/user-import/user-import.service.ts:107`, `m:identity/user-import/row-checker.ts` (`DEFAULT_POSITION_NAME`), `m:identity/user-import/save-import.dto.ts`, `m:identity/account-notices.ts`, `m:identity/account-created-mail.ts`, `api:config/configure-app.ts:65-68`, `schema:` (`User.autoFilledFields`), migration `20261230133052_user_auto_filled_fields`, and for the screen: `f:directory/components/upload-users-dialog.tsx` (`ResultStep`, `UploadUsersDialog`), `f:directory/components/upload-users-table.tsx` (`DecisionControl`), `f:directory/user-import-flow.ts` (`saveRows`), `f:directory/user-import.ts` (`savePayloadOf`, `canSave`, `saveLabel`, `applyRejection`, `closeEffect`), `f:directory/api.ts` (`saveUserImport`), `web:lib/api-client.ts:96,169` (`keepRows`, so the 400 keeps its `rows`) |
| DIR-20 | PM | As a PM, I want the preview of a file for one user type to list the active users of that type who are missing from the file, and to keep or archive each of them (with a reason and a note) in the same save, so that the users who left since last month are archived without opening each profile | `/pm/users` (Upload users, the section Not in this file) | `POST /auth/accounts/imports/preview` (field `userType` gives `missing`: `userId`, `name`, `email`, `billType`, `sbu`, `nonBilledSince`), `POST /auth/accounts/imports` (`userType` and `archive`: `userIds`, `reason`, `note`) | No | Implemented | `m:identity/user-import/user-import.service.ts:107` (`missingUsers`, `readArchive`, `refuseArchiveTargets`, `archiveUsers`), `m:directory/user-archive-write.ts:26,40` (`checkArchiveInput`, `archiveUserInTransaction`, also used by `m:directory/user-archive.service.ts`), `contracts:identity/user-import.ts`, and for the screen: `f:directory/components/upload-users-sections.tsx` (`MissingSection`, `ArchiveForm`), `f:directory/archive-reasons.ts`, `f:directory/user-import.ts` (`setMissingChoice`, `archiveNoteOf`, `savePayloadOf`, `withArchiveError`), `f:directory/user-import-flow.ts` (`saveRows`) |

```mermaid
flowchart TD
  subgraph PM["PM"]
    P1["Opens All Users"]
    P2["Filters or searches"]
    P3["Opens a profile"]
    P4{"What to do?"}
    P5["Edits user"]
    P6["Archives with reason and note"]
    P7["Writes feedback"]
    P8["Exports list"]
    P9["Manages teams"]
    P10["Opens Archive"]
    P11["Activates with new departure date"]
    P12["Chooses Central RND in the Resources filter"]
    P13["Filters by Bill Type or SBU, sorts by heading"]
    P14["Opens Actions: view, edit, archive or change billing"]
    P15["Submits Bill Type and Non-Billed Date"]
    P16["Clicks Upload users"]
    P17["Chooses Add or Skip for each new user, fixes the red cells (a yellow cell may stay) and presses Save"]
    P18["Reads how many users were added, updated, skipped and archived, and who got no account email"]
    P19["Chooses the user type of the file (required), for example Central RND"]
    P20["Reads the users who are not in the file and chooses keep or archive for each, with a reason and a note"]
    P21["Chooses an .xlsx or .csv file"]
    P22["Sees the Incomplete badge in All Users and on the profile"]
  end
  subgraph T["Trainee"]
    T1["Edits own name, bio, photo"]
    T2["Reads own Central R&D details"]
  end
  subgraph SYS["System / API"]
    S1["Returns users of this workspace only"]
    S2{"Edit allowed by departure rules?"}
    S3["Saves and ends sessions if archived"]
    S4["Stores new feedback version"]
    S5["Lists Central R&D users with the seven details and Duration (Days) calculated to today"]
    S6["Saves only Bill Type and Non-Billed Date"]
    S7["Reads the file, matches the headings, checks every row, saves nothing"]
    S8{"Checks every row again: any problem?"}
    S9["Saves all rows in one transaction: creates new users, updates existing users"]
    S10["Emails each new user the temporary password, at most 5 at a time"]
    S11["Fills what a new user left empty with defaults, marks the fields in autoFilledFields, turns other problems into warnings"]
    S12["Lists the active users of that type who are not in the file"]
    S13["Archives the chosen users in the same transaction, with the same writes as Archive user"]
  end
  X1["400 rule not met"]
  X2["409 concurrent change or duplicate"]
  X3["404 user is not in this workspace"]
  X4["400 file not readable, too large or wrong type (the browser stops a file over 5 MB first)"]
  X5["400 rows with their problems, nothing saved"]
  X6["409 data changed while saving, nothing saved"]
  X7["400 a user to archive is in the file or is not an active user of this type, nothing saved"]
  P1 --> S1
  S1 --> P2
  P2 --> P3
  P3 --> P4
  P4 -->|"edit"| P5
  P4 -->|"archive"| P6
  P4 -->|"feedback"| P7
  P5 --> S2
  S2 -->|"no"| X1
  S2 -->|"yes"| S3
  P6 --> S3
  P7 --> S4
  S4 -->|"changed at the same time"| X2
  P2 --> P8
  P1 --> P9
  P9 -->|"duplicate or linked team"| X2
  P10 --> P11
  P11 --> S2
  T1 --> S1
  P2 --> P12
  P12 --> S5
  S5 --> P13
  P13 --> P14
  P14 -->|"edit"| P5
  P14 -->|"archive"| P6
  P14 -->|"change billing"| P15
  P15 -->|"user is in another workspace"| X3
  P15 --> S6
  T2 --> S1
  P1 --> P16
  P16 --> P19
  P19 --> P21
  P21 -->|"not an .xlsx or .csv, empty, over 5 MB"| X4
  P21 --> S7
  S7 -->|"problems are listed per row"| P17
  P17 -->|"sends all rows"| S8
  S7 -->|"no problems"| S8
  S8 -->|"yes"| X5
  X5 -->|"fixes the rows"| P17
  S8 -->|"no"| S9
  S9 -->|"a row changed meanwhile"| X6
  S9 --> S10
  S10 --> P18
  X6 -->|"chooses the file again"| P21
  S7 --> S11
  S11 --> P17
  S7 -->|"a user type was chosen"| S12
  S12 --> P20
  P20 -->|"sends the users to archive with the rows"| S8
  S8 -->|"a user to archive is not allowed"| X7
  S9 -->|"archives the chosen users"| S13
  S13 --> S10
  P18 -->|"users who got a default are marked Incomplete"| P22
  P22 -->|"opens Edit user, checks the amber fields, saves: autoFilledFields is emptied"| P5
```

Notes: Archived and departed users sign in as inactive (AUTH-14). Departure rules are in `m:directory/departure-rules.ts`. A Central R&D user may have no departure date; the nightly job never archives a user with no date (SYS-02), and a user who stops being Central R&D must get a date (`m:directory/user-edit.service.ts:71-90`). The seven Central R&D details are saved as written (trimmed, empty is null, no fixed lists); the API refuses a value over its limit (`packages/contracts/src/directory/central-rnd.ts`). `PUT /directory/me` does not accept them. Duration (Days) is not a column: `centralRndOf` counts the whole days from the non-billed date to today in Asia/Dhaka (0 for today; no date or a future date gives none, shown as "Not set"), so the list, the profile, the own profile and the export always agree. The profile page also shows the learner roadmap (LRN-08) and skill profile (SKILL-17). The user upload (DIR-18, DIR-19, DIR-20) matches rows by Employee ID only: an ID of this workspace updates that user, a new ID creates a user, and a row with no ID, an archived user, or an ID used by a PM or by another workspace is skipped with a warning ("This ID is already used. This row is skipped."; nothing is said about the other account). An empty cell never clears a saved value, and the upload never leaves a user out of a team; it archives a user only when the PM names that user in `archive` (an active user of the chosen type, not in the file, with a reason and a note), never by omission. A position called Other can only be set when a user is added by hand; a new user whose position cell is empty or unreadable gets the position Other with the position name "Not set" (the database rule `chk_user_custom_position` needs a name) and `position` in `autoFilledFields`. Edit user empties `autoFilledFields` (the "Incomplete" mark); Activate does not. Every row is checked again by the server on save with the same rules as the preview, and again inside the transaction, so a row that changed in between stops the save with 409 and nothing is written. Temporary passwords are made by the server, stored hashed and only emailed (never returned, logged or put in an error); a mail that fails is reported as `emailNotSent` and never undoes the save. README contradiction: `f:directory/README.md:9-17` says the All Users table and Edit user are "still on the mock", but `f:directory/api.ts` calls the real endpoints (section 8).

### 4.3 SKILL: Skill Assessment (backend `assessment`, frontend `assessment`)

Context: backend `m:assessment` (controllers `assessment.controller.ts`, `assessment-overview.controller.ts`, `expertise-skill-profile.controller.ts`, `suggested-courses.controller.ts`); frontend `f:assessment` (`OnboardingPage`, `skill-quiz`, `AssessmentResults`, `PmAssessment`, `AssessmentTracker`, `SkillAnalysisPage`); status flow `PENDING_CONFIGURATION` → `READY_TO_START` → `IN_PROGRESS` → `SUBMITTED` (`schema:719`). All four resource types are eligible (`m:assessment/assessment.service.ts:27`).

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| SKILL-01 | Trainee | As a trainee, I want to submit the About you form, so that my PM can set up my assessment | `/trainee/onboarding` | `POST /assessment/intake`, `GET /assessment/current` | No | Implemented | `m:assessment/assessment.controller.ts:95,48`, `m:assessment/assessment.service.ts:250` |
| SKILL-02 | PM | As a PM, I want to see every trainee's assessment state in a tracker (up to 500 users, 25 per page, at most 100), so that I know who is waiting for me | `/pm/assessment` | `GET /assessment/overview` | No | Implemented | `m:assessment/assessment-overview.controller.ts:14`, `f:assessment/components/AssessmentTracker.tsx:78` |
| SKILL-03 | PM | As a PM, I want to set the duration in minutes (1 or more) and total marks (1 to 1000) for an intake, so that the trainee can be assessed | `/pm/assessment/intakes/[id]` | `GET /assessment/intakes/:id`, `PATCH /assessment/intakes/:id/configuration` | No | Implemented | `m:assessment/assessment.controller.ts:74,84`, `m:assessment/assessment.service.ts:166` |
| SKILL-04 | System | As the system, I want to queue a question-writing task when the PM saves the configuration, so that an agent can prepare questions | none | none | Yes (question set) | Implemented | `m:assessment/assessment.service.ts:197-200` |
| SKILL-05 | Trainee | As a trainee, I want to open or request my question set (5 requests per user per minute), so that I can see when it is ready | `/trainee/onboarding` | `GET`, `POST /assessment/intakes/:id/question-set` | No | Implemented | `m:assessment/assessment.controller.ts:105,136`, `m:assessment/expertise-questions.service.ts:104,112` |
| SKILL-06 | External Claude agent | As the agent, I want to save the questions in batches of 10 that match the plan (about 70 percent direct, 30 percent related topics; sections Theory, Analysis, Problem Solving, Pseudocode), so that the trainee gets a valid test | none (MCP) | `POST /mcp` tool `save_task_result` | Yes (writes questions) | Implemented | `m:assessment/expertise-question-set.handler.ts:28,32`, `m:assessment/expertise-question-plan.ts:31`, `m:assessment/expertise-question-batches.ts:4` |
| SKILL-07 | Trainee | As a trainee, I want to start the assessment and see the timer (deadline = start + duration), so that I know how long I have | `/trainee/onboarding` | `POST /assessment/intakes/:id/start`, `GET /assessment/intakes/:id/timer` | No | Implemented | `m:assessment/assessment.controller.ts:115,126`, `m:assessment/expertise-timer.service.ts:131` |
| SKILL-08 | Trainee | As a trainee, I want to answer, change and clear answers that are saved as I go, so that I do not lose work | `/trainee/onboarding` | `GET /assessment/intakes/:id/answers`, `PUT`, `DELETE /assessment/intakes/:id/answers/:questionId` | No | Implemented | `m:assessment/assessment.controller.ts:178,188,199`, `f:assessment/components/skill-quiz.tsx` |
| SKILL-09 | System | As the system, I want to record the quiz events (leaving the page, copying a question, pasting an answer; at most 200 events), so that the PM can judge integrity | `/trainee/onboarding` | `POST /assessment/intakes/:id/proctoring` | No | Implemented | `m:assessment/assessment.controller.ts:157`, `m:assessment/expertise-proctoring.service.ts:17`, `f:assessment/components/skill-quiz.tsx:58-201` |
| SKILL-10 | PM | As a PM, I want to see an integrity level per trainee in the tracker (high when 1 or more pastes or 5 or more away events) and the single recorded events of a submission, so that I can review suspicious work | `/pm/assessment`, `/pm/assessment/intakes/[id]` | `GET /assessment/overview`, `GET /assessment/intakes/:id/proctoring` | No | Implemented | `m:assessment/assessment.controller.ts:146`, `m:assessment/assessment-integrity.ts:4-6`, `f:assessment/components/AssessmentTracker.tsx:39-63`, `f:assessment/pages/AssessmentResults.tsx:114` |
| SKILL-11 | Trainee | As a trainee, I want to submit my answers, so that they are graded | `/trainee/onboarding` | `POST /assessment/intakes/:id/submit` | No | Implemented | `m:assessment/assessment.controller.ts:168` |
| SKILL-12 | System | As the system, I want to submit every in-progress assessment whose deadline passed (checked every 10 minutes), so that nobody stays open forever | none (cron) | none | No | Implemented | `m:assessment/expertise-submission.job.ts`, `api:scheduler/scheduled-jobs.service.ts:51` |
| SKILL-13 | System | As the system, I want to grade choice answers at once and queue a grading task when written answers exist, so that marks are fair | none | `POST /assessment/intakes/:id/grade`, `GET …/grade` | Yes (grades written answers) | Implemented | `m:assessment/expertise-results-pipeline.ts:35`, `m:assessment/expertise-grading.handler.ts:19`, `m:assessment/assessment.controller.ts:242,253` |
| SKILL-14 | System | As the system, I want to turn the marks into a skill analysis with a fixed rule (strong at 90 percent or more means apply, developing means practice, needs revision means review), so that advice is the same for everyone | none | `POST`, `GET /assessment/intakes/:id/skill-analysis`, `GET …/skill-results`, `POST`, `GET …/recommendations` | No | Implemented | `m:assessment/expertise-skill-rule.ts:18`, `m:assessment/assessment.controller.ts:209,220,231,263,274` |
| SKILL-15 | System | As the system, I want to queue a course-suggestion task for skills under 80 percent and save the suggestions, linking each to any course of the workspace with the same title and target skill, so that the PM sees courses to assign | none | `POST /mcp` tool `save_task_result` | Yes (suggests courses) | Implemented | `m:assessment/expertise-course-proposals.ts:29`, `m:assessment/expertise-course-suggestions.handler.ts:22,87-90` |
| SKILL-16 | Trainee | As a trainee, I want to see my result and skill analysis, so that I know what to practise | `/trainee/skill-analysis` | `GET /assessment/intakes/:id/latest-result`, `GET …/skill-results` | No | Implemented | `m:assessment/assessment.controller.ts:285,231`, `f:assessment/pages/SkillAnalysisPage.tsx` |
| SKILL-17 | PM | As a PM, I want to read a trainee's submitted attempts, answers and skill profile, so that I can coach them | `/pm/trainees/[id]`, `/pm/assessment` | `GET /assessment/users/:userId/submitted-attempts`, `GET /assessment/intakes/:id/submitted-answers`, `GET /assessment/users/:userId/skill-profile` | No | Implemented | `m:assessment/assessment.controller.ts:63,334`, `m:assessment/expertise-skill-profile.controller.ts:15` |
| SKILL-18 | PM | As a PM, I want to review suggested courses and assign or dismiss them, so that trainees get the right course | `/pm/courses` | `GET /assessment/suggestions`, `POST …/assign`, `POST …/dismiss` | No | Implemented | `m:assessment/suggested-courses.controller.ts:15,22,30`, `f:course-roadmap/api.ts:91-101` |
| SKILL-19 | Trainee | As a trainee, I want to ask for a retake after a graded submission, so that I can try again | `/trainee/skill-analysis` | `GET /assessment/retakes`, `PUT /assessment/intakes/:id/retake-intake`, `POST …/retake` | No | Implemented | `m:assessment/assessment.controller.ts:296,303,313`, `m:assessment/assessment.service.ts:365` |
| SKILL-20 | PM | As a PM, I want to approve or reject a retake request (the trainee gets a "Retake decided" notice), so that I control extra attempts | `/pm/assessment` | `PATCH /assessment/retakes/:id` | No | Implemented | `m:assessment/assessment.controller.ts:323`, `m:assessment/assessment.service.ts:403,465` |
| SKILL-21 | Trainee | As a trainee or PM, I want to see assessment notices (retake requests and decisions), so that I know what changed | assessment pages | `GET /assessment/notifications` | No | Implemented | `m:assessment/assessment.controller.ts:55`, `m:assessment/assessment.service.ts:88-132` |

```mermaid
flowchart TD
  subgraph T["Trainee"]
    T1["Submits About you form"]
    T2["Opens question set"]
    T3["Starts and answers with timer"]
    T4["Submits, or time is up"]
    T5["Sees result and skill analysis"]
    T6["Asks for retake"]
  end
  subgraph PM["PM"]
    P1["Sets minutes and total marks"]
    P2["Assigns or dismisses suggested courses"]
    P3{"Approve retake?"}
  end
  subgraph SYS["System / API"]
    S1["Creates intake and notifies all PMs"]
    S2["Saves READY_TO_START and queues task"]
    S3{"Questions ready?"}
    S4["Records proctoring events"]
    S5["Sweep submits overdue every 10 min"]
    S6{"Written answers?"}
    S7["Applies 90 percent skill rule"]
    S8{"Skills under 80 percent?"}
    S9["Saves result and notifies trainee and PMs"]
    S10["Creates new version PENDING_CONFIGURATION"]
  end
  subgraph AG["External Claude agent"]
    A1(["AI: writes question set"])
    A2(["AI: grades written answers"])
    A3(["AI: suggests courses"])
  end
  X1["Wait: Preparing"]
  X2["Retake rejected, no new version"]
  T1 --> S1
  S1 --> P1
  P1 --> S2
  S2 --> A1
  A1 --> S3
  T2 --> S3
  S3 -->|"no"| X1
  S3 -->|"yes"| T3
  T3 --> S4
  T3 --> T4
  S5 --> T4
  T4 --> S6
  S6 -->|"yes"| A2
  S6 -->|"no"| S7
  A2 --> S7
  S7 --> S8
  S8 -->|"yes"| A3
  S8 -->|"no"| S9
  A3 --> S9
  S9 --> T5
  S9 --> P2
  T5 --> T6
  T6 --> P3
  P3 -->|"yes"| S10
  P3 -->|"no"| X2
  S10 --> P1
```

Notes: Retake requests are computed on every read; a retake decision is a stored "Retake decided" notice since PR #68, and decisions made before it are still computed (`m:assessment/assessment.service.ts:143-148,465`). The About you submission is version 1; only after it is `SUBMITTED` does the web release the rest of the trainee menu (`f:shell/components/app-shell.tsx:126-131`). PMs get the notices "About you submitted" and "Skill report submitted"; the trainee gets "Assessment result" (`m:assessment/`, section 4.14).

### 4.4 CRS: Courses and AI course generation (backend `course`, frontend `course-roadmap`)

Context: backend `m:course` (controller `m:course/course.controller.ts`, class route `courses`); frontend `f:course-roadmap` (PM pages `/pm/courses…`); the PM generates a course, an external agent writes it, the PM assigns it.

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| CRS-01 | PM | As a PM, I want to see all courses of my workspace, so that I can pick one to assign or open | `/pm/courses` | `GET /courses` | No | Implemented | `m:course/course.controller.ts:51`, `f:course-roadmap/api.ts:15` |
| CRS-02 | PM | As a PM, I want to ask for a new course by title (an existing title is returned, an open draft is reused, 3 starts per PM per hour, 5 modules of 4 lessons by default), so that the agent writes it for me | `/pm/courses` | `POST /courses/generate` | Yes (course outline) | Implemented | `m:course/course.controller.ts:66`, `m:course/ai-course.service.ts:17,84,102-103`, `f:course-roadmap/api.ts:40` |
| CRS-03 | External Claude agent | As the agent, I want to save the outline (title up to 200 characters, 1 to 8 target skills) and then one lesson per task (500 to 800 words, headings, at most 2 code blocks of 15 lines, at most 3 references), so that the course gets real content | none (MCP) | `POST /mcp` tool `save_task_result` | Yes (outline and lessons) | Implemented | `m:course/course-outline.handler.ts:19,101`, `m:course/course-lesson.handler.ts:21`, `m:course/course-lesson.ts` |
| CRS-04 | System | As the system, I want to find a video for each lesson and create the course once the last lesson is saved, so that the PM can assign it | none | none | No | Implemented [up to 4 videos per module come from the YouTube Data API through `YOUTUBE_API_KEY`; E11 confirmed the deployed key on 2026-12-26 (not read from code); without a working key the course is built without videos] | `m:course/ai-course.service.ts:294,373-377`, `m:course/youtube.service.ts:50,83` |
| CRS-05 | PM | As a PM, I want to see my course drafts and how far they are, so that I know when a course will be ready | `/pm/courses` | `GET /courses/drafts`, `GET /courses/drafts/:id` | No | Implemented | `m:course/course.controller.ts:84,91`, `f:course-roadmap/api.ts:53` |
| CRS-06 | PM | As a PM, I want to assign a course to trainees with a due date and see who is assigned (trainees get a "Course assigned" notice), so that they start learning | `/pm/courses/[courseId]` | `GET`, `POST /courses/:id/assignments` | No | Implemented | `m:course/course.controller.ts:144,154`, `m:course/course.service.ts:339` |
| CRS-07 | PM | As a PM, I want to remove a trainee's assignment, so that a wrong assignment is undone | `/pm/courses/[courseId]` | `DELETE /courses/:id/assignments/:userId` | No | Implemented | `m:course/course.controller.ts:171` |
| CRS-08 | PM | As a PM, I want to see what deleting a course removes and then delete it (refused with 409 while the agent is still building it), so that old courses can go | `/pm/courses/[courseId]` | `GET /courses/:id/delete-impact`, `DELETE /courses/:id` | No | Implemented | `m:course/course.controller.ts:183,190`, `m:course/course-deletion.service.ts:85` |
| CRS-09 | PM | As a PM, I want to open a course, a module and a lesson to read the content, so that I can check quality | `/pm/courses/[courseId]`, `…/modules/[moduleId]`, `…/lessons/[lessonId]` | `GET /courses/:id`, `GET /courses/lessons/:lessonId` | No | Implemented | `m:course/course.controller.ts:197,97` |
| CRS-10 | PM | As a PM, I want to see the final assessment state of a course, so that I know who is waiting | `/pm/courses/[courseId]` | `GET /courses/:id/final-assessment` | No | Implemented | `m:course/course.controller.ts:58`, `f:course-roadmap/final-assessment-state.ts` |

```mermaid
flowchart TD
  subgraph PM["PM"]
    P1["Asks for a course by title"]
    P2["Sees draft progress"]
    P3["Assigns course with due date"]
    P4["Deletes course"]
  end
  subgraph SYS["System / API"]
    S1{"Title already exists?"}
    S2{"Open draft for this title?"}
    S3{"Under 3 starts this hour?"}
    S4["Creates draft and outline task"]
    S5["Creates one lesson task per lesson"]
    S6{"All lessons saved?"}
    S7["Finds videos and creates course"]
    S8["Notifies trainees Course assigned"]
    S9{"Course still being built?"}
    S10["Deletes course, lessons and files"]
  end
  subgraph AG["External Claude agent"]
    A1(["AI: writes outline"])
    A2(["AI: writes each lesson"])
  end
  X1["Returns the existing course"]
  X2["Returns the open draft"]
  X3["429 too many starts"]
  X4["409 still being built"]
  X5["Course built without videos"]
  P1 --> S1
  S1 -->|"yes"| X1
  S1 -->|"no"| S2
  S2 -->|"yes"| X2
  S2 -->|"no"| S3
  S3 -->|"no"| X3
  S3 -->|"yes"| S4
  S4 --> A1
  A1 --> S5
  S5 --> A2
  A2 --> S6
  S6 -->|"no"| P2
  S6 -->|"yes"| S7
  S7 -->|"no working key"| X5
  S7 --> P3
  X5 --> P3
  P3 --> S8
  P4 --> S9
  S9 -->|"yes"| X4
  S9 -->|"no"| S10
```

Notes: A rejected lesson is retried by the agent up to 3 times, then the task fails and the PM sees it on the AI tasks page (AIQ-07, AIQ-08). A course is assembled by `m:course/ai-course.service.ts`; references that are not `https` or do not answer within 5 seconds (3 redirects at most) are dropped (`m:course/url-address.ts`). Lesson files are stored in Supabase Storage, or on local disk when `LESSON_STORAGE=local` (forbidden in production) (`m:course/supabase-storage.service.ts`). Cancelling a draft that is still being built deletes it (`m:course/course-draft-cancel.ts`).

### 4.5 LRN: Learning roadmap (backend `learning` and `course`, frontend `course-roadmap`, `learning`)

Context: backend `m:learning` (`learning.controller.ts`, `pm-learner/pm-learner.controller.ts`) and the lesson read in `m:course/course.controller.ts`; frontend pages under `/trainee/roadmap`; a trainee sees only assigned courses.

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| LRN-01 | Trainee | As a trainee, I want to see the courses assigned to me, so that I know what to learn | `/trainee/roadmap` | `GET /courses/assigned/ids`, `GET /courses/:id` | No | Implemented | `m:course/course.controller.ts:134,197`, `f:course-roadmap/api.ts:86` |
| LRN-02 | Trainee | As a trainee, I want to open a course and see its modules with locks and progress, so that I know the next step | `/trainee/roadmap/[courseId]` | `GET /learning/roadmap/:courseId` | No | Implemented | `m:learning/learning.controller.ts:41`, `f:learning/api.ts:20` |
| LRN-03 | Trainee | As a trainee, I want to open a module and see its lessons, so that I can pick a lesson | `/trainee/roadmap/[courseId]/modules/[moduleId]` | `GET /learning/roadmap/:courseId/topics/:moduleId` | No | Implemented | `m:learning/learning.controller.ts:50`, `f:learning/api.ts:24` |
| LRN-04 | Trainee | As a trainee, I want to read a lesson, so that I can learn | `/trainee/roadmap/[courseId]/lessons/[lessonId]` | `GET /learning/roadmap/:courseId/lessons/:lessonId`, `GET /courses/lessons/:lessonId` | No | Implemented | `m:learning/learning.controller.ts:60`, `m:course/course.controller.ts:97`, `f:learning/api.ts:31` |
| LRN-05 | Trainee | As a trainee, I want to mark a lesson complete (only if it is assigned and its module is open), so that my progress counts | `/trainee/roadmap/[courseId]/lessons/[lessonId]` | `POST /learning/lessons/:lessonId/complete` | No | Implemented | `m:learning/learning.controller.ts:70`, `m:learning/learning.service.ts` (completeLesson), `f:learning/api.ts:47` |
| LRN-06 | System | As the system, I want a module to open only when every lesson of the module before it is complete, so that trainees learn in order | none | none | No | Implemented | `m:course/module-unlock.ts` |
| LRN-07 | System | As the system, I want to mark a module mastered when its lessons are done and give verified-module XP (10) once, waiting as PENDING when it would pass the daily cap (XP-15), so that effort is rewarded | none | none | No | Implemented | `m:learning/learning.service.ts` (masterModuleIfDone), `m:growth-core/xp/reward.service.ts:105` |
| LRN-08 | PM | As a PM, I want to see a trainee's roadmap and progress, so that I can coach them | `/pm/trainees/[id]` | `GET /learning/users/:userId/roadmap` | No | Implemented | `m:learning/pm-learner/pm-learner.controller.ts:35`, `f:directory/profile-parts-api.ts:13` |

```mermaid
flowchart TD
  subgraph T["Trainee"]
    T1["Opens My Roadmap"]
    T2["Opens a course"]
    T3["Opens a module"]
    T4{"Module open?"}
    T5["Reads a lesson"]
    T6["Marks lesson complete"]
  end
  subgraph PM["PM"]
    P1["Opens trainee profile"]
    P2["Sees roadmap and progress"]
  end
  subgraph SYS["System / API"]
    S1{"Course assigned to me?"}
    S2["Saves completion once and writes event"]
    S3{"All lessons of module done?"}
    S4["Marks module mastered"]
    S5["Gives module XP after commit"]
    S6{"All lessons of course done?"}
    S7["Creates course final assessment"]
  end
  X1["404 not found"]
  X2["Locked: finish the module before"]
  T1 --> T2
  T2 --> S1
  S1 -->|"no"| X1
  S1 -->|"yes"| T3
  T3 --> T4
  T4 -->|"no"| X2
  T4 -->|"yes"| T5
  T5 --> T6
  T6 --> S2
  S2 --> S3
  S3 -->|"yes"| S4
  S3 -->|"no"| T3
  S4 --> S5
  S5 --> S6
  S6 -->|"yes"| S7
  S6 -->|"no"| T3
  P1 --> P2
```

Notes: Completing a lesson takes a lock per learner so two clicks cannot count twice; the first completion writes a `LESSON_COMPLETED` event (`m:learning/learning.service.ts`). The topic states `SELF_DONE` and `SKIPPED` exist in the schema and are only mentioned in a comment of `m:course/module-unlock.ts:11`; nothing writes them (section 8). If the XP call fails after commit it is logged only.

### 4.6 PCK: Progress Check and course final assessment (backend `ai-assessment`, frontend `ai-assessment`)

Context: backend `m:ai-assessment` (`ai-assessment.controller.ts`; services `ai-assessment.service.ts`, `final-assessment.service.ts`); `m:course/course-assessment.service.ts` for course finals; frontend `f:ai-assessment` (`FinalAssessmentPage`, `MyFinalAssessmentPage`). Two kinds: `PROGRESS_CHECK` (weekly or monthly, PM starts it) and `COURSE_FINAL` (opens when a trainee completes all lessons).

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| PCK-01 | PM | As a PM, I want to ask for a question draft for one trainee and a weekly or monthly period (3 to 8 or 6 to 15 questions, 5 requests per PM per minute), so that I can review questions first | `/pm/final-assessment` | `POST /pm/ai-assessment/questions` | Yes (progress questions) | Implemented | `m:ai-assessment/ai-assessment.controller.ts:29`, `m:ai-assessment/ai-assessment.service.ts:17,21-27,76`, `f:ai-assessment/api.ts:26` |
| PCK-02 | PM | As a PM, I want to open a draft to see when the questions are ready, so that I can keep the ones I want | `/pm/final-assessment` | `GET /pm/ai-assessment/drafts/:id` | No | Implemented | `m:ai-assessment/ai-assessment.controller.ts:36` |
| PCK-03 | PM | As a PM, I want to assign a Progress Check from a ready draft (one unfinished check per trainee), so that the trainee takes it | `/pm/final-assessment` | `POST /pm/ai-assessment/assessments` | No | Implemented | `m:ai-assessment/ai-assessment.controller.ts:45`, `m:ai-assessment/final-assessment.service.ts:119-124`, `f:ai-assessment/api.ts:29` |
| PCK-04 | PM | As a PM, I want to list and open assessments with their state, so that I can follow up | `/pm/final-assessment` | `GET /pm/ai-assessment/assessments`, `GET …/assessments/:id` | No | Implemented | `m:ai-assessment/ai-assessment.controller.ts:51,57` |
| PCK-05 | System | As the system, I want to open a course final assessment when a trainee completes every lesson (5 to 240 minutes) and ask the agent for its questions, so that learning ends with a test | none | none | Yes (course final questions) | Implemented | `m:course/course-assessment.service.ts:41,109`, `m:course/course-assessment.handler.ts:27` |
| PCK-06 | Trainee | As a trainee, I want to see my assessments and results, so that I know what to take | `/trainee/final-assessment` | `GET /me/final-assessments`, `GET /me/final-assessments/:id` | No | Implemented | `m:ai-assessment/ai-assessment.controller.ts:95,100`, `f:ai-assessment/api.ts:43` |
| PCK-07 | Trainee | As a trainee, I want to start, answer and be proctored (at most 200 events kept, 900 events per user per minute), so that my work is recorded | `/trainee/final-assessment` | `POST …/:id/start`, `PUT …/:id/answers`, `POST …/:id/events` | No | Implemented | `m:ai-assessment/ai-assessment.controller.ts:106,111,117`, `m:ai-assessment/final-assessment.service.ts:48,337,342` |
| PCK-08 | Trainee | As a trainee, I want to submit my answers (choice marks are set by the server), so that the report can be written | `/trainee/final-assessment` | `POST /me/final-assessments/:id/submit` | No | Implemented | `m:ai-assessment/ai-assessment.controller.ts:123`, `m:ai-assessment/final-assessment.service.ts:385,400-410` |
| PCK-09 | External Claude agent | As the agent, I want to save the progress report for a submitted assessment, so that the PM and trainee get written feedback | none (MCP) | `POST /mcp` tool `save_task_result` | Yes (progress report) | Implemented | `m:ai-assessment/progress-report.handler.ts:20`, `m:ai-assessment/ai-assessment-report.ts:11` |
| PCK-10 | PM | As a PM, I want to ask for the report again, so that a failed or poor report is replaced | `/pm/final-assessment` | `POST /pm/ai-assessment/assessments/:id/report` | Yes (progress report) | Implemented | `m:ai-assessment/ai-assessment.controller.ts:63`, `m:ai-assessment/final-assessment.service.ts:197-199` |
| PCK-11 | PM | As a PM, I want to confirm the marks of a course final (whole numbers 0 to 100, comment up to 600 characters), so that the trainee gets the result and course-final XP if the score is 70 or more | `/pm/final-assessment` | `POST /pm/ai-assessment/assessments/:id/confirm` | No | Implemented | `m:ai-assessment/ai-assessment.controller.ts:69`, `m:ai-assessment/final-assessment.service.ts:213-256`, `m:ai-assessment/course-final-review.ts:52` |
| PCK-12 | PM | As a PM, I want to close an overdue assessment or take back one that was not started, so that stale items are cleared | `/pm/final-assessment` | `POST …/:id/close`, `DELETE /pm/ai-assessment/assessments/:id` | No | Implemented | `m:ai-assessment/ai-assessment.controller.ts:75,81`, `m:ai-assessment/final-assessment.service.ts:265-276` |

```mermaid
flowchart TD
  subgraph PM["PM"]
    P1["Asks for question draft for a trainee"]
    P2["Keeps questions and assigns check"]
    P3["Confirms course final marks"]
    P4["Closes overdue or cancels not started"]
  end
  subgraph T["Trainee"]
    T1["Opens My Progress Check"]
    T2["Starts and answers"]
    T3["Submits"]
    T4["Sees result"]
  end
  subgraph SYS["System / API"]
    S1{"Unfinished check already?"}
    S2["Sets choice marks and queues report task"]
    S3{"Course final?"}
    S4["Score 70 or more means READY_FOR_INDUSTRY"]
    S5["Gives course final XP"]
    S6["Opens course final when all lessons done"]
  end
  subgraph AG["External Claude agent"]
    A1(["AI: writes questions"])
    A2(["AI: writes progress report"])
  end
  X1["409 not finished"]
  X2["Waits for PM review"]
  P1 --> A1
  A1 --> P2
  P2 --> S1
  S1 -->|"yes"| X1
  S1 -->|"no"| T1
  S6 --> A1
  T1 --> T2
  T2 --> T3
  T3 --> S2
  S2 --> A2
  A2 --> S3
  S3 -->|"yes"| X2
  X2 --> P3
  S3 -->|"no"| T4
  P3 --> S4
  S4 -->|"ready"| S5
  S4 -->|"not ready"| T4
  S5 --> T4
  P4 --> T4
```

Notes: Only a course final is confirmed by a PM; a Progress Check gets its verdict from the report (`m:ai-assessment/final-assessment.service.ts:216`). XP failure after confirm is logged and does not undo the confirm. Time limits are checked on the server. README contradiction: `m:ai-assessment/README.md` says the AI call has a 60 second timeout, but the API makes no AI call; `60_000` in the code is a rate-limit window (section 8).

### 4.7 SPR: Daily sprint (backend `sprint`, frontend `sprint`)

Context: backend `m:sprint` (`sprint.controller.ts` for trainees, `pm-sheet.controller.ts`, `pm-reports.controller.ts`, `pm-user-sprint.controller.ts` for PMs); frontend `f:sprint` (`DailySprintPage`, `PmDailySprintsPage`). Friday and Saturday are weekend days (`m:attendance/calc/constants.ts:7`).

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| SPR-01 | Trainee | As a trainee, I want to see my sprint board for a day, so that I know my tasks | `/trainee/daily-sprint` | `GET /sprint/board` | No | Implemented | `m:sprint/sprint.controller.ts:52` |
| SPR-02 | Trainee | As a trainee, I want to add, edit and delete my own tasks (other people's tasks answer 404), so that my plan is current | `/trainee/daily-sprint` | `POST /sprint/tasks`, `PATCH`, `DELETE /sprint/tasks/:id` | No | Implemented | `m:sprint/sprint.controller.ts:61,71,81`, `f:sprint/api.ts:35` |
| SPR-03 | Trainee | As a trainee, I want to carry open tasks of the previous working day into today (each task once), so that I do not retype them | `/trainee/daily-sprint` | `POST /sprint/carry-forward` | No | Implemented | `m:sprint/sprint.controller.ts:88`, `f:sprint/api.ts:60` |
| SPR-04 | Trainee | As a trainee, I want to submit my day (one submission per day), so that my PM and my streak see it | `/trainee/daily-sprint` | `POST /sprint/submit` | No | Implemented | `m:sprint/sprint.controller.ts:98`, `f:sprint/api.ts:65` |
| SPR-05 | System | As the system, I want to give 20 XP when the day is submitted before the cutoff (default 10:00) and re-check streak and badges after commit, so that on-time work is rewarded | none | `POST /sprint/submit` | No | Implemented | `m:sprint/sprint.service.ts:76-77`, `m:growth-core/xp/reward.service.ts` (recordSprint), `m:growth-core/triggers/growth-triggers.service.ts:39` |
| SPR-06 | Trainee | As a trainee, I want to see my summary and history, so that I can see my record | `/trainee/daily-sprint` | `GET /sprint/summary`, `GET /sprint/history` | No | Implemented | `m:sprint/sprint.controller.ts:105,110`, `f:sprint/api.ts:70` |
| SPR-08 | PM | As a PM, I want to create a weekly sheet for a team and list weeks, so that I can track the team | `/pm/daily-sprints` | `GET`, `POST /pm/sprint/weeks` | No | Implemented | `m:sprint/pm-sheet.controller.ts:55,69`, `f:sprint/api.ts:96` |
| SPR-09 | PM | As a PM, I want to open a week sheet and edit cells (conflict check by version, 409 `CELL_CONFLICT`), so that two PMs do not overwrite each other | `/pm/daily-sprints` | `GET /pm/sprint/weeks/:id/sheet`, `PUT /pm/sprint/cells` | No | Implemented | `m:sprint/pm-sheet.controller.ts:83,97`, `f:sprint/api.ts:118` |
| SPR-10 | PM | As a PM, I want to export a week to a spreadsheet, so that I can share it | `/pm/daily-sprints` | `GET /pm/sprint/weeks/:id/export` | No | Implemented | `m:sprint/pm-sheet.controller.ts:119`, `m:sprint/pm-sheet.xlsx.ts` |
| SPR-11 | PM | As a PM, I want daily, weekly, two-weekly and monthly sprint reports, so that I see trends | `/pm/daily-sprints` | `GET /pm/sprint/reports` | No | Implemented | `m:sprint/pm-reports.controller.ts:36` |
| SPR-12 | PM | As a PM, I want to see one trainee's sprint summary and board, so that I can coach them | `/pm/trainees/[id]` | `GET /pm/sprint/users/:userId/summary`, `GET …/board` | No | Implemented | `m:sprint/pm-user-sprint.controller.ts:24,30` |

```mermaid
flowchart TD
  subgraph T["Trainee"]
    T1["Opens Daily Sprint"]
    T2["Adds, edits, deletes tasks"]
    T3["Carries over open tasks"]
    T4["Submits the day"]
    T5["Sees XP and streak"]
  end
  subgraph PM["PM"]
    P1["Creates week sheet for a team"]
    P2["Edits sheet cells"]
    P3["Exports sheet"]
    P4["Reads sprint reports"]
  end
  subgraph SYS["System / API"]
    S1{"Already submitted today?"}
    S2{"Before cutoff?"}
    S3["Gives 20 XP in same transaction"]
    S4["Re-checks streak and badges after commit"]
    S5{"Cell version still current?"}
    S6["Saves cell and bumps version"]
  end
  X1["409 already submitted"]
  X2["Submitted late: no sprint XP"]
  X3["409 cell conflict"]
  T1 --> T2
  T2 --> T3
  T3 --> T4
  T4 --> S1
  S1 -->|"yes"| X1
  S1 -->|"no"| S2
  S2 -->|"no"| X2
  S2 -->|"yes"| S3
  S3 --> S4
  S4 --> T5
  X2 --> S4
  P1 --> P2
  P2 --> S5
  S5 -->|"no"| X3
  S5 -->|"yes"| S6
  S6 --> P3
  P4 --> P1
```

Notes: Late means at or after the cutoff in `XpRule.sprintCutoff` (strictly before the cutoff is on time) (`m:sprint/sprint.service.ts`). Archived users cannot write. The weekly sheet's Blockers column is also read by attendance (ATT-10).

### 4.8 ATT: Attendance, leave and reconciliation (backend `attendance`, frontend `attendance`)

Context: backend `m:attendance` (controllers `attendance.controller.ts`, `leave/`, `manual/`, `meetings/`, `reconciliation/`; ERP client in `erp/`; sync in `sync/`); frontend `f:attendance` (`ErpPage`, `PmAttendancePage`, API `f:attendance/api.ts:39-108`). The ERP is a sample client in development and an empty stub in production.

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| ATT-01 | Trainee | As a trainee, I want to see my attendance by day (range up to 62 days) with the data source shown (the page ERP opens the part named in `?tab=`: `leave`, `erp` or `reconciliation`, and the leave part when there is no `?tab=` or another value; it follows a change of the address while it is open; the "Leave decided" notice in the bell opens `?tab=leave` and "View Attendance History" on the dashboard opens `?tab=erp`), so that I can check my record | `/trainee/erp` | `GET /attendance/erp` | No | Implemented | `m:attendance/attendance.controller.ts:19`, `m:attendance/dto/erp-attendance.dto.ts:22`, `m:attendance/attendance.service.ts:101`, `f:attendance/pages/ErpPage.tsx:30-40`, `f:attendance/erp-tab.ts`, `f:dashboard/pages/TraineeDashboardPage.tsx:257` |
| ATT-02 | PM | As a PM, I want to see the attendance of any trainee in my workspace, so that I can follow up | `/pm/attendance` | `GET /attendance/erp` | No | Implemented | `m:attendance/attendance.controller.ts:19`, `f:attendance/api.ts:39` |
| ATT-03 | System | As the system, I want one rule to decide each day (weekend Friday and Saturday, holiday, out of period, record, approved leave, in progress; absent is worked out, not stored), so that every screen shows the same status | none | `GET /attendance/erp` | No | Implemented | `m:attendance/calc/day-status.ts`, `m:attendance/calc/constants.ts:7`, `m:attendance/README.md` |
| ATT-04 | PM | As a PM, I want to enter attendance for a trainee by hand (late after 09:30 Dhaka time; refused when a record exists), so that a missing day is filled | `/pm/attendance` | `POST /attendance/manual` | No | Implemented | `m:attendance/manual/manual-attendance.controller.ts:15`, `m:attendance/manual/manual-attendance.service.ts:25,56,58`, `f:attendance/api.ts:108` |
| ATT-05 | Trainee | As a trainee, I want to request leave (Personal, Annual or Other; refused when it overlaps a pending or approved request; every PM gets a "Leave requested" notice that opens `/pm/attendance?tab=leave`), so that my PM can approve it | `/trainee/erp` | `POST /leave` | No | Implemented | `m:attendance/leave/leave.controller.ts:14`, `m:attendance/leave/leave.service.ts:71,92`, `f:attendance/pages/PmAttendancePage.tsx:36` |
| ATT-06 | Trainee | As a trainee, I want to see my leave requests and decisions, so that I know the outcome | `/trainee/erp` | `GET /leave/mine` | No | Implemented | `m:attendance/leave/leave.controller.ts:21` |
| ATT-07 | PM | As a PM, I want to list leave requests, so that I can decide on them | `/pm/attendance` | `GET /leave` | No | Implemented | `m:attendance/leave/leave.controller.ts:27` |
| ATT-08 | PM | As a PM, I want to approve or decline a leave request with a note of 1 to 500 characters (a decided request is final; the trainee gets a "Leave decided" notice that opens `/trainee/erp?tab=leave`, and the trainee page opens its leave part for that address, see ATT-01 for the three values of `?tab=`), so that the days count as leave and freeze the streak | `/pm/attendance` | `PATCH /leave/:id/decision` | No | Implemented | `m:attendance/leave/leave.controller.ts:33`, `m:attendance/leave/leave.service.ts:116,128,148`, `f:attendance/pages/ErpPage.tsx`, `f:attendance/erp-tab.ts` |
| ATT-09 | Trainee | As a trainee, I want to ask to correct past dates (one open request, reason 1 to 1000 characters), so that a wrong record is reviewed | `/trainee/erp` | `POST /reconciliation`, `GET /reconciliation/mine` | No | Implemented | `m:attendance/reconciliation/reconciliation.controller.ts:14,20`, `m:attendance/reconciliation/reconciliation.service.ts:51` |
| ATT-10 | PM | As a PM, I want to list and resolve reconciliation requests, so that records are corrected | `/pm/attendance` | `GET /reconciliation`, `PATCH /reconciliation/:id/resolve` | No | Implemented | `m:attendance/reconciliation/reconciliation.controller.ts:26,32`, `m:attendance/reconciliation/reconciliation.service.ts:90` |
| ATT-11 | Trainee | As a trainee or PM, I want to see DS meeting notes built from the Blockers column of the DS sheet, so that missed meetings are visible (a trainee sees a fixed label, not the PM text) | `/trainee/erp`, `/pm/attendance` | `GET /attendance/meetings` | No | Implemented | `m:attendance/meetings/meetings.controller.ts:16`, `m:attendance/meetings/meetings.service.ts:15-70`, `m:attendance/meetings/blocker-parser.ts` |
| ATT-12 | System | As the system, I want to copy attendance and holidays from the school ERP into the database, so that the screens are filled without typing | none | none | No | Disabled [the production ERP client is an empty stub that throws "not implemented"; the sync runs only at development start with sample data; no cron and no route start it] | `m:attendance/erp/erp.module.ts`, `m:attendance/sync/erp-sync.service.ts:30`, `m:attendance/sync/dev-bootstrap.service.ts`, `api:modules/attendance/docs/erp-v2-handover.md` |

```mermaid
flowchart TD
  subgraph T["Trainee"]
    T1["Opens ERP page (the tab named in ?tab=, the leave part by default)"]
    T2["Requests leave"]
    T3["Asks to correct past dates"]
  end
  subgraph PM["PM"]
    P1["Opens Attendance"]
    P2["Enters attendance by hand"]
    P3{"Approve leave?"}
    P4["Resolves correction request"]
  end
  subgraph SYS["System / API"]
    S1["Works out each day status"]
    S2{"Dates overlap an open request?"}
    S3["Saves request as pending and notifies every PM"]
    S4["Marks days as leave, re-checks streak, notifies trainee"]
    S5{"Record already exists?"}
    S6["Saves PM entered record"]
  end
  subgraph ERP["School ERP"]
    E1["Stub in production, sample data in development"]
  end
  X1["409 overlap"]
  X2["409 use reconciliation"]
  X3["Leave declined with note, trainee notified"]
  X4["Sync is not started by any job"]
  T1 --> S1
  P1 --> S1
  T2 --> S2
  S2 -->|"yes"| X1
  S2 -->|"no"| S3
  S3 --> P3
  P3 -->|"yes"| S4
  P3 -->|"no"| X3
  T3 --> P4
  P1 --> P2
  P2 --> S5
  S5 -->|"yes"| X2
  S5 -->|"no"| S6
  S6 --> S1
  E1 --> X4
```

Notes: A leave request notifies every PM and a leave decision notifies the trainee (`m:attendance/leave/leave.service.ts:92,148`); reconciliation requests send no notice. The ERP source badge shows `SAMPLE` or `LIVE` from `erp.mode` (`m:attendance/attendance.service.ts:101`). Approving leave calls the streak recheck (`m:attendance/leave/leave.service.ts:128`).

### 4.9 XP: XP, levels, streaks and badges (backend `growth-core`, frontend `gamification-core`)

Context: backend `m:growth-core` (controllers `xp.controller.ts`, `settings.controller.ts`, `streak-badges.controller.ts`; all use `GamificationHttp()`, `m:growth-core/http/actor.guard.ts:61`); frontend `f:gamification-core` (`TraineeGamificationPage`, `PmGamificationPage`). XP sources: `ON_TIME_SPRINT`, `VERIFIED_MODULE`, `FINAL_ASSESSMENT`, `KUDOS`, `QUEST`, `MANUAL_ADJUSTMENT`, `STREAK_MILESTONE` (`schema:1439`); statuses `PENDING`, `AWARDED`, `HELD`, `REJECTED`, `REVERSED`.

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| XP-01 | Trainee | As a trainee, I want to see my XP, level, streak, insights and XP history, so that I know how I am doing | `/trainee/gamification` | `GET /me/growth`, `GET /me/growth/insights`, `GET /me/xp-events` | No | Implemented | `m:growth-core/xp.controller.ts:105,112,119`, `f:gamification-core/api.ts:48-53` |
| XP-02 | Trainee | As a trainee or PM, I want to see the badges and the level ladder, so that I know what to aim for | `/trainee/gamification`, `/pm/gamification` | `GET /badges`, `GET /levels` | No | Implemented | `m:growth-core/streak-badges.controller.ts:31`, `m:growth-core/settings.controller.ts:31`, `f:gamification-core/api.ts:61,87` |
| XP-03 | PM | As a PM, I want a growth summary of the workspace and of one trainee, so that I can see who is active | `/pm/gamification` | `GET /pm/growth-summary`, `GET /pm/users/:id/growth` | No | Implemented | `m:growth-core/xp.controller.ts:91,98` |
| XP-04 | PM | As a PM, I want to list XP events and decide on them (award, hold, reject, reverse; a reason is always required; awarding a PENDING or HELD event pays the base times the PM review multiplier, rounded half up and at least 1), so that doubtful XP is checked | `/pm/gamification` | `GET /pm/xp-events`, `POST /pm/xp-events/:id/decision` | No | Implemented | `m:growth-core/xp.controller.ts:67,34`, `m:growth-core/xp/review-moves.ts`, `m:growth-core/xp/xp-review.service.ts:98`, `m:growth-core/xp/review-multiplier.ts:7` |
| XP-05 | PM | As a PM, I want to add or take away XP by hand (a non-zero whole number and a reason), so that I can correct mistakes | `/pm/gamification` | `POST /pm/xp-adjustments` | No | Implemented | `m:growth-core/xp.controller.ts:50`, `m:growth-core/xp/adjustment-input.ts` |
| XP-06 | PM | As a PM, I want to read and change the XP rules (verified module 10, module daily cap 30, on-time sprint 20, final assessment 40, kudos 5, streak milestone 25 XP every 5 days, review multiplier 1, engagement drop 30 percent, sprint cutoff 10:00 and the kudos limits), each with help text, so that rewards fit the programme | `/pm/gamification` | `GET`, `PUT /pm/xp-rules` | No | Implemented | `m:growth-core/settings.controller.ts:17,24`, `m:growth-core/xp/xp-rules.defaults.ts:6-20`, `f:gamification-core/components/xp-rules-form.tsx:14-24` |
| XP-07 | PM | As a PM, I want to set the level ladder (first level starts at 0 XP, thresholds rise), so that levels match the programme | `/pm/gamification` | `PUT /pm/levels` | No | Implemented | `m:growth-core/settings.controller.ts:37`, `m:growth-core/levels/level-set.ts:23-49` |
| XP-08 | PM | As a PM, I want to create and retire badges (special by hand, or behavioural by rule with a threshold of 1 or more), so that achievements are recognised | `/pm/gamification` | `POST /pm/badges`, `POST /pm/badges/:id/retire` | No | Implemented | `m:growth-core/streak-badges.controller.ts:60,86` |
| XP-09 | PM | As a PM, I want to award a badge to a trainee, see who has it and revoke it (a revoked badge is never re-awarded), so that badges stay fair | `/pm/gamification` | `GET`, `POST /pm/badges/:id/awards`, `POST /pm/badge-awards/:id/revoke` | No | Implemented | `m:growth-core/streak-badges.controller.ts:94,107,120` |
| XP-10 | PM | As a PM, I want to give a trainee a streak freeze for a day, so that a good reason does not break the streak | `/pm/gamification` | `POST /pm/streak-freezes` | No | Implemented | `m:growth-core/streak-badges.controller.ts:43` (trigger call at l.56) |
| XP-11 | System | As the system, I want to record each XP award once per source key and set its first status (sprint, course final and streak milestones are awarded at once, module XP at once unless it passes the daily cap, kudos starts pending), so that XP is never doubled | none | none | No | Implemented | `m:growth-core/xp/reward.service.ts`, `m:growth-core/xp/initial-status.ts` |
| XP-12 | System | As the system, I want to recalculate every active user's streak and automatic badges every night, so that nothing is missed | none (cron) | none | No | Implemented | `m:growth-core/triggers/growth-triggers.service.ts:78`, `api:scheduler/scheduled-jobs.service.ts:53` |
| XP-13 | System | As the system, I want to tell the trainee about a level up, a new badge, a revoked badge and an XP decision, so that they see the result | none | none | No | Implemented | `m:growth-core/levels/levels.service.ts:72`, `m:growth-core/badges/badges.service.ts:286,296`, `m:growth-core/xp/xp-review.service.ts:112` |
| XP-14 | Trainee | As a trainee, I want a Weekly Hackathon card with a challenge, so that I can join it | `/trainee/gamification` | none | No | Disabled [the card is a "Coming soon" placeholder with no data and no API] | `f:gamification-core/components/my-growth.tsx:144-152` |
| XP-15 | System | As the system, I want module XP that would take a learner's AWARDED module XP of the day (Asia/Dhaka) above the daily cap to wait as PENDING for a PM, never split, while the module still becomes mastered, so that one day cannot pay too much | none | none | No | Implemented | `m:growth-core/xp/reward.service.ts:221,242` |
| XP-16 | System | As the system, I want to pay the streak milestone XP (25 by default) each time a running streak reaches a multiple of the milestone days (5, 10, 15 ...), once per streak and multiple, so that steady work is rewarded (a milestone older than 7 days is not paid, so the first nightly run after a deploy can still pay one from the last 7 days) | none | none | No | Implemented | `m:growth-core/xp/reward.service.ts:21,176,185`, `m:growth-core/streak/streak.service.ts:72` |
| XP-17 | System | As the system, I want every Monday to compare each active trainee's AWARDED XP of the last full week (Monday to Sunday) with the week before and, when it fell by the alert percent or more, send every PM of the workspace one "Engagement drop" notice per trainee and week, so that PMs see who is slipping | none (cron) | none | No | Implemented | `m:growth-core/alerts/engagement-drop-alert.service.ts:42,91,117,127`, `m:growth-core/triggers/growth-triggers.service.ts:114`, `contracts:notifications/index.ts:46` |

```mermaid
flowchart TD
  subgraph SRC["XP sources in other modules"]
    R1["On-time daily sprint"]
    R2["Verified module"]
    R3["Course final score 70 or more"]
    R4["Kudos"]
    R5["Quest verified"]
    R6["Streak milestone every 5 days"]
  end
  subgraph SYS["System / API"]
    S1["Records XP once per source key"]
    S2{"Kudos, or module XP over the daily cap?"}
    S3["Status AWARDED at once"]
    S4["Status PENDING for PM review"]
    S5["Updates level and notifies trainee"]
    S6["Nightly check at 00:10 Asia/Dhaka"]
    S7["Recomputes streak and badges"]
    S8{"Monday and weekly XP fell by the alert percent?"}
  end
  subgraph PM["PM"]
    P1["Reviews pending XP, multiplier applied on award"]
    P2["Adds manual XP adjustment"]
    P3["Edits rules, levels, badges"]
    P4["Grants streak freeze"]
    P5["Gets Engagement drop notice"]
  end
  subgraph T["Trainee"]
    T1["Sees XP, level, streak, badges"]
  end
  R1 --> S1
  R2 --> S1
  R3 --> S1
  R4 --> S1
  R5 --> S1
  R6 --> S1
  S1 --> S2
  S2 -->|"no"| S3
  S2 -->|"yes"| S4
  S4 --> P1
  P1 -->|"award"| S3
  P2 --> S3
  S3 --> S5
  S5 --> T1
  S6 --> S7
  S7 --> R6
  S6 --> S8
  S8 -->|"yes"| P5
  P4 --> S7
  S7 --> T1
  P3 --> S7
```

Notes: A streak counts working days with an on-time sprint; Friday and Saturday, approved leave, public holidays and PM freezes neither count nor break it (`m:growth-core/streak/compute-streak.ts`). Kudos XP and module XP over the daily cap wait for a PM; sprint, course-final and streak milestone XP are awarded at once and only the PM can reverse them. A reversed milestone is not paid again, because its key stays.

### 4.10 ENG: Kudos, leaderboard and quests (backend `engagement`, frontend `engagement`)

Context: backend `m:engagement` (`kudos.controller.ts`, `leaderboard.controller.ts`, `quests.controller.ts`; `GamificationHttp()`); frontend `f:engagement` (`f:engagement/api.ts`), shown inside the gamification pages.

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| ENG-01 | Trainee | As a trainee, I want to send kudos with a message and a category (Helpful, Great explanation, Teamwork) to a peer of my own resource type, so that I can thank them | `/trainee/gamification` | `POST /kudos` | No | Implemented | `m:engagement/kudos.controller.ts:24`, `m:engagement/kudos/kudos.service.ts`, `f:engagement/api.ts:163` |
| ENG-02 | Trainee | As a trainee, I want to see how many kudos I can still send and receive this week, so that I plan my thanks (default limits: 3 sent per week, 7 days between kudos to the same person, a weekly cap of 15 on kudos received) | `/trainee/gamification` | `GET /me/kudos-limits` | No | Implemented | `m:engagement/kudos.controller.ts:39`, `m:engagement/kudos/kudos.service.ts:108,117,141`, `m:growth-core/xp/xp-rules.defaults.ts`, `f:engagement/api.ts:142` |
| ENG-03 | Trainee | As a trainee or PM, I want to see the kudos feed (a PM sees all, a trainee sees their own), so that thanks are visible | `/trainee/gamification`, `/pm/gamification` | `GET /kudos` | No | Implemented | `m:engagement/kudos.controller.ts:46`, `f:engagement/api.ts:147,170` |
| ENG-04 | System | As the system, I want to flag mutual kudos in the same week as suspicious and tell the PMs, so that gaming is caught | none | `POST /kudos` | No | Implemented | `m:engagement/kudos/kudos.service.ts:183,191` |
| ENG-05 | Trainee | As a trainee or PM, I want to see the leaderboard for the week, the month or all time, so that I see how people compare | `/trainee/gamification`, `/pm/gamification` | `GET /leaderboard` | No | Implemented | `m:engagement/leaderboard.controller.ts:18`, `m:engagement/leaderboard/leaderboard.service.ts:75`, `f:engagement/api.ts:123` |
| ENG-06 | Trainee | As a trainee, I want to see my own standing, so that I know my rank | `/trainee/gamification` | `GET /me/leaderboard-standing` | No | Implemented | `m:engagement/leaderboard.controller.ts:29`, `f:engagement/api.ts:76` |
| ENG-07 | Trainee | As a trainee, I want to hide myself from the leaderboard, so that I keep my privacy | `/trainee/gamification` | `GET`, `PUT /me/leaderboard-preference` | No | Implemented | `m:engagement/leaderboard.controller.ts:35,42`, `f:engagement/api.ts:135,137` |
| ENG-08 | PM | As a PM, I want to create a quest with a target and a reward, so that trainees have a goal | `/pm/gamification` | `POST /pm/quests` | No | Implemented | `m:engagement/quests.controller.ts:11` |
| ENG-09 | PM | As a PM, I want to record quest progress and verify it (the reward is paid once, nothing is paid below the target), so that completed quests are rewarded | `/pm/gamification` | `POST /pm/quests/:id/progress`, `POST /pm/quests/:id/verify` | No | Implemented | `m:engagement/quests.controller.ts:28,42` |
| ENG-10 | Trainee | As a trainee, I want to see the quests and my progress, so that I know what to do | `/trainee/gamification` | `GET /quests`, `GET /me/quest-progress` | No | Implemented | `m:engagement/quests.controller.ts:53,59`, `f:engagement/api.ts:78,84` |
| ENG-11 | PM | As a PM, I want to see everyone's quest progress, so that I can verify | `/pm/gamification` | `GET /pm/quest-progress` | No | Implemented | `m:engagement/quests.controller.ts:66` |

```mermaid
flowchart TD
  subgraph T["Trainee"]
    T1["Picks a peer and writes kudos"]
    T2["Sees leaderboard and standing"]
    T3["Hides self from leaderboard"]
    T4["Sees quests and progress"]
  end
  subgraph PM["PM"]
    P1["Creates quest"]
    P2["Records and verifies progress"]
    P3["Reviews suspicious kudos XP"]
  end
  subgraph SYS["System / API"]
    S1{"Within weekly send limit?"}
    S2{"Cooldown for this person passed?"}
    S3{"Mutual kudos this week?"}
    S4["Saves kudos and pending XP"]
    S5["Flags suspicious and notifies PMs"]
    S6{"Progress at target?"}
    S7["Pays quest reward once"]
  end
  X1["429 or 409 limit reached"]
  X2["400 not allowed: self, archived or other resource type"]
  X3["No reward below target"]
  T1 --> S1
  S1 -->|"no"| X1
  S1 -->|"yes"| S2
  S2 -->|"no"| X1
  S2 -->|"yes"| S3
  S3 -->|"yes"| S5
  S3 -->|"no"| S4
  S5 --> S4
  S4 --> P3
  T1 -->|"to self or wrong type"| X2
  P1 --> T4
  P2 --> S6
  S6 -->|"yes"| S7
  S6 -->|"no"| X3
  T3 --> T2
```

Notes: Exact status codes for the limit failures were not traced, so X1 shows both. Leaderboard windows are `weekly`, `monthly` and `all`; a hidden trainee still earns XP. All amounts come from the XP rules (XP-06).

### 4.11 RPT: Reports (backend `reports`, frontend `reports`)

Context: backend `m:reports` (`reports.controller.ts`, `reports.service.ts`, `reports.aggregator.ts`, `reports.repository.ts`); frontend `f:reports` (`PmReportView`, `TraineeReportView`, API `f:reports/api.ts`).

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| RPT-01 | PM | As a PM, I want to see a trainee's report data for a weekly, two-weekly or monthly period (lessons and modules, sprint tasks and submissions, attendance, leave, skill assessment, feedback, XP and badges, read from other modules), so that I can judge progress | `/pm/reports` | `GET /pm/reports` | No | Implemented | `m:reports/reports.controller.ts:28`, `m:reports/reports.aggregator.ts`, `f:reports/api.ts` |
| RPT-02 | PM | As a PM, I want to prepare a report for a period (refused outside the training period), so that I start a report record | `/pm/reports` | `POST /pm/reports/prepare` | No | Implemented | `m:reports/reports.controller.ts:45` |
| RPT-03 | PM | As a PM, I want to save a new version of a report and read an old one, so that my edits are kept | `/pm/reports` | `POST /pm/reports/:id/versions`, `GET …/versions/:versionId` | No | Implemented | `m:reports/reports.controller.ts:54,64` |
| RPT-04 | PM | As a PM, I want to publish a saved version, so that the trainee can read it (the trainee gets a "Report published" notice that opens that version) | `/pm/reports` | `POST /pm/reports/:id/publish` | No | Implemented | `m:reports/reports.controller.ts:75`, `m:reports/reports.service.ts:258,311`, `contracts:notifications/index.ts:48` |
| RPT-05 | PM | As a PM or trainee, I want to print a report or save it as PDF from the browser, so that I can share it | `/pm/reports`, `/trainee/reports` | none | No | Implemented | `f:reports/components/PmReportView.tsx:309`, `f:reports/components/TraineeReportView.tsx:38` |
| RPT-06 | Trainee | As a trainee, I want to see my own live report for the period, so that I know where I stand | `/trainee/reports` | `GET /me/reports/live` | No | Implemented | `m:reports/reports.controller.ts:106`, `f:reports/api.ts:90` |
| RPT-07 | Trainee | As a trainee, I want to list my own published report versions (newest first) and open one read only, so that I can read what my PM published | `/trainee/reports` | `GET /me/reports/published`, `GET /me/reports/published/:versionId` | No | Implemented | `m:reports/reports.controller.ts:90,103,110`, `f:reports/components/TraineeReportView.tsx:154` |

```mermaid
flowchart TD
  subgraph PM["PM"]
    P1["Opens Reports and picks trainee and period"]
    P2["Prepares report"]
    P3["Saves a version"]
    P4["Publishes a version"]
    P5["Prints or saves as PDF in the browser"]
  end
  subgraph T["Trainee"]
    T1["Opens My Reports"]
    T2["Sees live report"]
    T3["Opens a published version"]
    T4["Prints or saves as PDF in the browser"]
  end
  subgraph SYS["System / API"]
    S1["Reads sprint, attendance, learning, assessments"]
    S2{"Inside training period?"}
    S3["Stores version as draft"]
    S4["Marks version published"]
    S5["Notifies trainee: Report published"]
  end
  X1["400 outside training period"]
  P1 --> S1
  S1 --> P2
  P2 --> S2
  S2 -->|"no"| X1
  S2 -->|"yes"| P3
  P3 --> S3
  S3 --> P4
  P4 --> S4
  S4 --> S5
  S5 --> T3
  P3 --> P5
  T1 --> S1
  S1 --> T2
  T1 --> T3
  T3 --> T4
```

Notes: `GET /me/reports/live` returns live data, and `GET /me/reports/published` returns only versions a PM published; drafts are never sent to the trainee (`m:reports/reports.controller.ts:87-110`). The PDF record route was removed by PR #69; printing is done by the browser. The aggregator also reads the `Integration` and `MeetingAttendance` tables for its Teams source; nothing writes them, so that source reads as unavailable (`m:reports/reports.aggregator.ts:79,142,409-412`).

### 4.12 POL: Policy (backend `policy`, frontend `policy`)

Context: backend `m:policy` (`policy.controller.ts`, `policy.service.ts`, `pdf-reader.ts`, `sectionize.ts`, `policy-file-storage.ts`); frontend `f:policy` (`PmPolicyPage`, `PolicyPage`, API `f:policy/api.ts:19-35`). Defaults: file at most 10 MB (ceiling 50 MB), at most 100 pages (ceiling 500) (`m:policy/policy.config.ts:8-16`); the original PDF is stored in the database (`DatabasePolicyFileStorage`).

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| POL-01 | PM | As a PM, I want to upload a policy PDF that is read into sections as a draft, so that I do not retype it | `/pm/policy` | `POST /policy/drafts` | No | Implemented | `m:policy/policy.controller.ts:50`, `m:policy/policy.service.ts:98`, `m:policy/pdf-reader.ts`, `m:policy/sectionize.ts` |
| POL-02 | PM | As a PM, I want to open and edit a draft, so that I can fix reading mistakes | `/pm/policy` | `GET /policy/drafts/:id`, `PATCH /policy/drafts/:id` | No | Implemented | `m:policy/policy.controller.ts:57,63` |
| POL-03 | PM | As a PM, I want to publish a draft (409 if it is not a draft or another version was published at the same time), so that it becomes the active policy | `/pm/policy` | `POST /policy/drafts/:id/publish` | No | Implemented | `m:policy/policy.controller.ts:73`, `m:policy/policy.service.ts:216-230` |
| POL-04 | PM | As a PM, I want to list versions and make an older version active again, so that I can go back | `/pm/policy` | `GET /policy/versions`, `POST /policy/versions/:id/activate` | No | Implemented | `m:policy/policy.controller.ts:80,86`, `m:policy/policy.service.ts:241-248`, `f:policy/api.ts:26` |
| POL-05 | PM | As a PM, I want to download the original PDF of a version, so that I keep the source | `/pm/policy` | `GET /policy/versions/:id/file` | No | Implemented | `m:policy/policy.controller.ts:93` |
| POL-06 | Trainee | As a trainee or PM, I want to read the active policy, so that I know the rules | `/trainee/policy`, `/pm/policy` | `GET /policy` | No | Implemented | `m:policy/policy.controller.ts:44`, `f:policy/api.ts:19` |

```mermaid
flowchart TD
  subgraph PM["PM"]
    P1["Uploads policy PDF"]
    P2["Edits draft sections"]
    P3["Publishes draft"]
    P4["Activates an older version"]
  end
  subgraph SYS["System / API"]
    S1{"PDF within size and page limits?"}
    S2["Reads text into sections and stores original"]
    S3{"Still a draft and no clash?"}
    S4["Makes version ACTIVE and archives the old one"]
  end
  subgraph T["Trainee"]
    T1["Reads active policy"]
  end
  X1["400 invalid file or content"]
  X2["409 cannot publish"]
  P1 --> S1
  S1 -->|"no"| X1
  S1 -->|"yes"| S2
  S2 --> P2
  P2 --> P3
  P3 --> S3
  S3 -->|"no"| X2
  S3 -->|"yes"| S4
  P4 --> S4
  S4 --> T1
```

Notes: Only one version is active. Nothing records that a trainee has read or accepted the policy.

### 4.13 DSH: Dashboards (backend `dashboard`, frontend `dashboard`)

Context: backend `m:dashboard` (`dashboard.controller.ts`, `dashboard.service.ts`, `user-summary.service.ts`); frontend `f:dashboard` (`PmDashboardPage`, `TraineeDashboardPage`, API `f:dashboard/api.ts:11,16`).

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| DSH-01 | PM | As a PM, I want a dashboard with user counts by sector, today's attendance tally, the top 3 performers by skill assessment marks, course counts and today's sprint counts, so that I see the programme at a glance | `/pm/dashboard` | `GET /dashboard/pm` | No | Implemented | `m:dashboard/dashboard.controller.ts:21`, `m:dashboard/dashboard.service.ts`, `f:dashboard/api.ts:11` |
| DSH-02 | PM | As a PM, I want a short summary per user, so that I can spot who needs help | `/pm/dashboard` | `GET /dashboard/pm/user-summaries` | No | Implemented | `m:dashboard/dashboard.controller.ts:28`, `m:dashboard/user-summary.service.ts` |
| DSH-03 | Trainee | As a trainee, I want my own dashboard with my course counts and next lesson, my final assessments and Progress Checks with their state, and this month's attendance, so that I know what is next | `/trainee/dashboard` | `GET /dashboard/me` | No | Implemented | `m:dashboard/dashboard.controller.ts:36`, `f:dashboard/api.ts:16` |

```mermaid
flowchart TD
  subgraph PM["PM"]
    P1["Opens dashboard"]
    P2["Reads cards and top performers"]
    P3["Opens AI tasks card"]
  end
  subgraph T["Trainee"]
    T1["Opens dashboard"]
  end
  subgraph SYS["System / API"]
    S1["Reads users, attendance, learning and sprint of this workspace"]
    S3["Builds trainee view with final assessments"]
  end
  P1 --> S1
  S1 --> P2
  P2 --> P3
  T1 --> S3
```

Notes: Top performers come from submitted skill assessments, which do run. The exam counts that read `QuestionSet` and `Attempt` were removed by PR #69 with those tables. The dashboard README says the PM dashboard has "Skill reports", "Course requests" and "Leave requests" work cards; the response type has none of them (section 8).

### 4.14 NTF: Notifications (backend `notifications`, frontend `notifications`)

Context: backend `m:notifications` (`notifications.controller.ts`, `notification-preferences.controller.ts`, `notifications.service.ts`); frontend `f:notifications` (bell in the shell; API `f:notifications/api.ts:22-45`). Channel: in-app only, stored in the `Notification` table. Types are defined in `contracts:notifications/index.ts` from line 22 (`NOTIFICATION_TYPES`).

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| NTF-01 | Trainee | As a trainee or PM, I want a bell with my notices, so that I see what happened | bell in the page header | `GET /notifications` | No | Implemented | `m:notifications/notifications.controller.ts:36`, `f:notifications/api.ts:22` |
| NTF-02 | Trainee | As a trainee or PM, I want an unread count, so that I know when something is new | bell in the page header | `GET /notifications/unread-count` | No | Implemented | `m:notifications/notifications.controller.ts:45`, `f:notifications/api.ts:27` |
| NTF-03 | Trainee | As a trainee or PM, I want to mark one notice or all notices read, so that the count goes down | bell in the page header | `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` | No | Implemented | `m:notifications/notifications.controller.ts:57,51`, `f:notifications/api.ts:35` |
| NTF-04 | PM | As a PM, I want to turn groups of notices on or off (Account security is always shown; a trainee always gets every notice), so that my bell is quiet | `/pm/settings` | `GET`, `PUT /notifications/preferences` | No | Implemented | `m:notifications/notification-preferences.controller.ts:23,28`, `f:notifications/api.ts:40,45` |
| NTF-05 | System | As the system, I want to write a notice in the same request as the event (account security, assessment, skill report, assessment result, course assigned, AI course ready, kudos, suspicious kudos, level up, XP decision, new badge, badge revoked, engagement drop, report published, Progress Check assigned, submitted and result, final assessment), so that people hear about it | none | none | No | Implemented | `m:notifications/notifications.service.ts`, `m:course/course.service.ts:339`, `m:course/ai-course.service.ts:354`, `m:ai-assessment/progress-report.handler.ts:99`, `m:growth-core/alerts/engagement-drop-alert.service.ts:127`, `m:reports/reports.service.ts:314` |
| NTF-06 | System | As the system, I want to notify every PM of a leave request (the notice opens `/pm/attendance?tab=leave`), and notify the trainee of a leave decision (the notice opens `/trainee/erp?tab=leave`, where the page opens its leave part, see ATT-01) and of a retake decision, so that nothing waits unseen | none | none | No | Implemented | `m:attendance/leave/leave.service.ts:38-39,92,148`, `m:assessment/assessment.service.ts:143-148,465`, `contracts:notifications/index.ts:22` |

```mermaid
flowchart TD
  subgraph SYS["System / API"]
    S1["Event happens in a module"]
    S2{"Recipient is a PM?"}
    S3{"PM turned this group off?"}
    S4["Stores notice"]
    S5["Hides it from the bell only"]
    S6["Leave requested: every PM"]
    S7["Leave decided or Retake decided: the trainee"]
  end
  subgraph PM["PM"]
    P1["Sees notice in bell"]
    P2["Edits notice groups in Settings"]
  end
  subgraph T["Trainee"]
    T1["Sees every notice in bell"]
    T2["Marks read"]
  end
  S1 --> S6
  S1 --> S7
  S6 --> S4
  S7 --> S4
  S1 --> S4
  S4 --> S2
  S2 -->|"no"| T1
  S2 -->|"yes"| S3
  S3 -->|"yes"| S5
  S3 -->|"no"| P1
  P2 --> S3
  T1 --> T2
```

Notes: Group switches change only what the PM sees; the notice is still stored (`m:notifications/notification-bell.service.ts`). Every notice type in `contracts:notifications/index.ts` now has a sender in API code (spec files excluded). PR #68 removed the types Appeal, Retake request, Course request decided and DS meeting scheduled, which nothing sent.

### 4.15 AIQ: AI task queue and MCP agent (backend `ai-tasks`, `mcp-tokens`, `mcp`; frontend `ai-tasks`, `mcp`)

Context: backend `m:ai-tasks` (`ai-task.service.ts`, `ai-task-pm.controller.ts`, `ai-task-pm.service.ts`), `m:mcp-tokens` (`mcp-tokens.controller.ts`, `mcp-tokens.service.ts`), `m:mcp` (`mcp.controller.ts`, `mcp.server.ts`, `mcp-host.guard.ts`, `mcp-token.guard.ts`); frontend `f:ai-tasks`, `f:mcp` (token card on `/pm/settings`). Task kinds: `QUESTION_SET`, `PROGRESS_REPORT`, `PROGRESS_QUESTIONS`, `ASSESSMENT_GRADING`, `COURSE_SUGGESTIONS`, `COURSE_OUTLINE`, `COURSE_LESSON`, `COURSE_ASSESSMENT` (`schema:2321`). Statuses: `QUEUED`, `CLAIMED`, `DONE`, `FAILED`, `CANCELLED`.

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| AIQ-01 | PM | As a PM, I want to create a connection token (name up to 60 characters, valid 1 to 30 days, 30 by default, at most 5 active) and see its secret once, so that my Claude agent can connect | `/pm/settings` | `POST /mcp-tokens` | No | Implemented | `m:mcp-tokens/mcp-tokens.controller.ts:26`, `m:mcp-tokens/mcp-tokens.service.ts:69-100`, `contracts:mcp/index.ts:31-36`, `f:mcp/api.ts:18` |
| AIQ-02 | PM | As a PM, I want to list my tokens (expired and revoked ones are deleted when I list), so that I see what is active | `/pm/settings` | `GET /mcp-tokens` | No | Implemented | `m:mcp-tokens/mcp-tokens.controller.ts:33`, `m:mcp-tokens/mcp-tokens.service.ts:63,100`, `f:mcp/api.ts:14` |
| AIQ-03 | PM | As a PM, I want to revoke a token (it is deleted; someone else's token answers 404), so that a lost token stops working | `/pm/settings` | `DELETE /mcp-tokens/:id` | No | Implemented | `m:mcp-tokens/mcp-tokens.controller.ts:40`, `m:mcp-tokens/mcp-tokens.service.ts:116`, `f:mcp/api.ts:28` |
| AIQ-04 | External Claude agent | As the agent, I want to list the open tasks of the PM who owns my token, so that I can pick work | none (MCP) | `POST /mcp` tool `list_ai_tasks` | No | Implemented | `m:mcp/mcp.controller.ts:22`, `m:mcp/mcp.server.ts:88`, `m:mcp/mcp-token.guard.ts:13`, `m:mcp/mcp-host.guard.ts` |
| AIQ-05 | External Claude agent | As the agent, I want to claim a task (a lease of 30 minutes; an expired lease can be claimed again), so that only one agent works on it | none (MCP) | `POST /mcp` tool `claim_ai_task` | No | Implemented | `m:mcp/mcp.server.ts:118`, `m:ai-tasks/ai-task.service.ts:19` |
| AIQ-06 | External Claude agent | As the agent, I want to read the context and rules of a task, so that I know what to produce | none (MCP) | `POST /mcp` tool `get_task_context` | No | Implemented | `m:mcp/mcp.server.ts:141` |
| AIQ-07 | External Claude agent | As the agent, I want to save a result that the server checks (a rejected result can be fixed and sent again, at most 3 rejected saves), so that bad output never reaches a trainee | none (MCP) | `POST /mcp` tool `save_task_result` | Yes (the agent's output) | Implemented | `m:mcp/mcp.server.ts:164`, `m:ai-tasks/ai-task.service.ts:31` |
| AIQ-08 | PM | As a PM, I want to see how many AI tasks wait, run and failed, the list, and a warning when no agent has answered for 10 minutes, so that I know the agent is working | `/pm/ai-tasks`, dashboard card | `GET /pm/ai-tasks/summary`, `GET /pm/ai-tasks` | No | Implemented | `m:ai-tasks/ai-task-pm.controller.ts:15,22`, `m:ai-tasks/ai-task.service.ts:21`, `f:ai-tasks/api.ts:12,15`, `f:ai-tasks/components/ai-tasks-card.tsx` |
| AIQ-09 | PM | As a PM, I want to retry a failed or cancelled task or cancel an open one (cancelling an unfinished course draft deletes it), so that stuck work moves on | `/pm/ai-tasks` | `POST /pm/ai-tasks/:id/requeue`, `POST /pm/ai-tasks/:id/cancel` | No | Implemented | `m:ai-tasks/ai-task-pm.controller.ts:29,36`, `f:ai-tasks/api.ts:16,17`, `m:course/course-draft-cancel.ts` |
| AIQ-10 | System | As the system, I want only one open task per workspace, kind and target, and an audit event for every change, so that work is never doubled and can be traced | none | none | No | Implemented | `m:ai-tasks/ai-task.service.ts`, `schema:2321` |

```mermaid
flowchart TD
  subgraph PM["PM"]
    P1["Creates MCP token in Settings"]
    P2["Copies token into Claude agent"]
    P3["Sees AI tasks page"]
    P4["Retries or cancels a task"]
  end
  subgraph SYS["System / API"]
    S1["Module enqueues a task"]
    S2{"Open task for same target exists?"}
    S3["Checks host and token, 120 requests per minute"]
    S4{"Result valid?"}
    S5["Marks DONE and runs the module handler"]
    S6{"3 rejected saves?"}
    S7["Marks FAILED and notifies PM"]
    S8["Lease 30 min then can be claimed again"]
  end
  subgraph AG["External Claude agent"]
    A1(["AI: lists open tasks"])
    A2(["AI: claims one task"])
    A3(["AI: reads context"])
    A4(["AI: saves result"])
  end
  X1["Reuses the open task"]
  X2["Rejected with reason, agent may fix"]
  X3["Token or host refused"]
  P1 --> P2
  P2 --> S3
  S3 -->|"refused"| X3
  S3 -->|"ok"| A1
  S1 --> S2
  S2 -->|"yes"| X1
  S2 -->|"no"| A1
  A1 --> A2
  A2 --> S8
  A2 --> A3
  A3 --> A4
  A4 --> S4
  S4 -->|"yes"| S5
  S4 -->|"no"| X2
  X2 --> S6
  S6 -->|"no"| A3
  S6 -->|"yes"| S7
  S7 --> P3
  S5 --> P3
  P3 --> P4
  P4 --> S1
```

Notes: `GET` and `DELETE` on `/mcp` answer 405 "Use POST" (`m:mcp/mcp.controller.ts:29`). The MCP server is stateless; the caller is known from the token, never from tool input; an unexpected error is returned as `internal_error` (`m:mcp/mcp.server.ts`). The token is `bs23mcp_` plus 32 random bytes; only its hash is stored. Allowed hosts come from `MCP_ALLOWED_HOSTS` (default `localhost`, `127.0.0.1`, `[::1]`). Without a connected agent every task stays `QUEUED`; no job times tasks out.

### 4.16 SYS: Scheduled jobs and health (backend `scheduler`, `health`)

Context: `api:scheduler/scheduled-jobs.module.ts`, `api:scheduler/scheduled-jobs.service.ts`, `api:health/health.controller.ts`. The four jobs started at bootstrap are described in section 3; two stories sit in the module that owns them (SKILL-12, XP-12); the archive job and the rate-limit cleanup are here (SYS-02, SYS-04).

| ID | Actor | User story | Entry point | API endpoint(s) | AI | Status | Evidence |
|---|---|---|---|---|---|---|---|
| SYS-01 | System | As the system, I want to start the four jobs when the API starts (unless `SCHEDULED_JOBS=off`; a wrong cron value falls back to the default with a warning; a job that is still running is skipped), so that nobody has to run a cron service | none | none | No | Implemented | `api:scheduler/scheduled-jobs.service.ts:47,51-53,66,96`, `apps/api/README.md` |
| SYS-02 | System | As the system, I want to archive users whose departure date has passed (a user with no departure date, which only a Central R&D user may have, is never archived), end their sessions and cancel unused reset links every night at 00:05 Asia/Dhaka, so that departed people lose access | none (cron) | none | No | Implemented | `m:identity/account-lifecycle.service.ts:17`, `api:scheduler/scheduled-jobs.service.ts:52` |
| SYS-03 | Anyone | As an operator or a monitor, I want a live check and a ready check (503 when the database is down), so that I can see if the API works | none | `GET /health/live`, `GET /health/ready` | No | Implemented | `api:health/health.controller.ts:14,19` |
| SYS-04 | System | As the system, I want to delete the sign-in rate-limit counters whose window is over every night at 00:20 Asia/Dhaka and log how many went, so that the table does not grow | none (cron) | none | No | Implemented | `m:identity/rate-limit.ts` (`deleteExpired`), `api:scheduler/scheduled-jobs.service.ts:66`, `api:scheduler/scheduled-jobs.config.ts:47-50` |

```mermaid
flowchart TD
  subgraph SYS["System / API"]
    S1["API starts"]
    S2{"SCHEDULED_JOBS is off?"}
    S3["Registers four cron jobs"]
    S4["Every 10 min: submit overdue assessments"]
    S5["00:05 Dhaka: archive departed users"]
    S6["00:10 Dhaka: streak and badge check"]
    S9["00:20 Dhaka: delete expired sign-in counters"]
    S7{"Previous run still going?"}
    S8["Logs counts, never row data"]
  end
  subgraph OP["Operator"]
    O1["Calls health live and ready"]
  end
  X1["No jobs start"]
  X2["Run is skipped"]
  X3["503 database down"]
  S1 --> S2
  S2 -->|"yes"| X1
  S2 -->|"no"| S3
  S3 --> S4
  S3 --> S5
  S3 --> S6
  S3 --> S9
  S4 --> S7
  S5 --> S7
  S6 --> S7
  S9 --> S7
  S7 -->|"yes"| X2
  S7 -->|"no"| S8
  O1 -->|"database unreachable"| X3
```

Notes: With more than one API instance every instance runs the jobs; the jobs are safe to repeat but repeat work (`apps/api/README.md`). The ERP sync has no job (ATT-12).

### 4.17 Frontend mock audit

I looked for mock or fixture code in `apps/web`: no file name contains fixture, mock, stub, fake or sample (`git ls-files apps/web`, 0 files), and no file imports a `fixtures` or `mock` module. Every screen reads its data through `web:lib/api-client.ts` and a feature `api.ts`. Old README files still mention `fixtures.ts` (10 feature READMEs) and one says part of the directory is "still on the mock"; the code does not match them (section 8).

| Feature | Screens or code importing the mock (runtime) | Screens importing the real client | Effect on stories |
|---|---|---|---|
| auth | none | login, forgot, reset and change password pages (`f:auth/api.ts`) | none |
| assessment | none | `OnboardingPage`, `skill-quiz`, `AssessmentResults`, `PmAssessment`, `AssessmentTracker` (`f:assessment/api.ts:55`) | none |
| ai-assessment | none | `FinalAssessmentPage`, `MyFinalAssessmentPage` (`f:ai-assessment/api.ts`) | none |
| ai-tasks | none | `ai-tasks-page`, `ai-tasks-card` (`f:ai-tasks/api.ts`) | none |
| attendance | none | `ErpPage`, `PmAttendancePage` (`f:attendance/api.ts:39-108`) | none |
| course-roadmap | none | course pages and roadmap pages (`f:course-roadmap/api.ts`) | none |
| dashboard | none | `PmDashboardPage`, `TraineeDashboardPage` (`f:dashboard/api.ts:11,16`) | none |
| directory | none | `UsersPage`, `UserProfilePage`, `ArchivePage`, dialogs (`f:directory/api.ts`, `f:directory/profile-parts-api.ts`) | none (README is wrong) |
| engagement | none | kudos, leaderboard and quest components (`f:engagement/api.ts`) | none |
| gamification-core | none | `TraineeGamificationPage`, `PmGamificationPage` (`f:gamification-core/api.ts`) | Weekly Hackathon card has no data source at all (XP-14) |
| learning | none | roadmap lesson pages (`f:learning/api.ts:20-47`) | none |
| mcp | none | token card on `/pm/settings` (`f:mcp/api.ts`) | none |
| notifications | none | bell and settings (`f:notifications/api.ts`); the bell also uses `localStorage` (`f:notifications/components/notification-bell.tsx:17,113`), which is not mock data | none |
| policy | none | `PmPolicyPage`, `PolicyPage` (`f:policy/api.ts`) | none |
| reports | none | `PmReportView`, `TraineeReportView` (`f:reports/api.ts`) | none |
| sprint | none | `DailySprintPage`, `PmDailySprintsPage` (`f:sprint/api.ts`) | none |
| shell | none | `SettingsPage`, `ProfilePage` use the directory, mcp and notifications clients | none |
| privacy | none | no API: static text | none |

Backend sample data (backend only): `DummyErpClient` (mode `SAMPLE`) used when `ERP_PROVIDER` is `dummy`, refused in production (`m:attendance/erp/dummy-erp.client.ts:43`); `AttendanceDevBootstrap` maps up to four users to dummy ids in development (`m:attendance/sync/dev-bootstrap.service.ts`); seed scripts `apps/api/prisma/seed/seed.ts` and `seed-perf.ts` are run by hand. Two test-fixture files, `m:ai-assessment/ai-assessment-report.fixture.ts` and `m:course/course-assessment.fixture.ts`, are imported only by spec files.

### 4.18 Feature flag route check

No flag hides a route group in either app. The web has no feature flags (only `NEXT_PUBLIC_API_URL` in `web:lib/api-client.ts`, 1 file, and `API_ORIGIN` in `apps/web/next.config.ts`), and the API registers every controller at all times (`api:app.module.ts:26-53`). Backend settings change what a route returns or how it behaves; they never answer 404 for a whole feature. I did not read deployed values.

| Controller | Route | Role | Line | Note |
|---|---|---|---|---|
| `m:identity/identity.controller.ts` | `POST /auth/password/forgot` | public | 129 | `IDENTITY_EXPOSE_DEV_TOKENS=true` outside production puts the raw reset token in the answer; `MAIL_PROVIDER` decides whether a mail is sent |
| `m:identity/identity.controller.ts` | `POST /auth/accounts/trainees` | PM | 157 | credentials mail is sent only when the mail provider delivers (`brevo`) |
| `m:course/course.controller.ts` | `POST /courses/generate` | PM | 66 | `AI_DEV_SMALL=true` builds 2 modules of 2 lessons instead of 5 of 4 (`m:course/ai-course.service.ts:77,102-103`) |
| `m:course/course.controller.ts` | `GET /courses/lessons/:lessonId` | PM or assigned trainee | 97 | `LESSON_STORAGE=local` stores lesson files on disk instead of Supabase (refused in production) |
| `m:attendance/attendance.controller.ts` | `GET /attendance/erp` | PM, trainee | 19 | `ERP_PROVIDER` picks the sample client or the production stub; the answer carries `sourceMode` |
| `api:scheduler/scheduled-jobs.service.ts` | none (jobs) | System | 42 | `SCHEDULED_JOBS=off` starts no job |

Search run: the flag names above were found by reading `process.env` and `ConfigService.get` uses in `apps/api/src` and `.env.example` (names only); the web was searched for `NEXT_PUBLIC_` (1 file) and `middleware` (0 files).

## 5. AI steps

All eight AI steps are tasks in one queue. The API builds the task, stores it, checks the saved result and acts on it; the model work is done by a Claude agent that a PM connects with an MCP token (AIQ-01 to AIQ-07). The API holds no model name, no model key and no AI provider call. Search terms for that conclusion are in section 8, search 13.

| # | Feature | Where | Generates | Trigger | Model / key | Output check | Failure behaviour |
|---|---|---|---|---|---|---|---|
| 1 | Skill Assessment questions | `m:assessment/expertise-question-set.handler.ts:28,32` | question set (batches of 10, four sections) | PM saves duration and marks (`m:assessment/assessment.service.ts:197-200`) or trainee asks for the set (`m:assessment/expertise-questions.service.ts:112`) | none in the repo; the PM's own agent and token | handler validation with codes `validation_failed`, `batch_required`, `invalid_batch`, `batches_missing`, and `target_not_ready` (fatal) | after 3 rejected saves the task is `FAILED`; the PM sees it on `/pm/ai-tasks` and can retry or cancel; the trainee sees "Preparing" |
| 2 | Skill Assessment grading | `m:assessment/expertise-grading.handler.ts:19` | marks for written answers | submit with written answers (`m:assessment/expertise-results-pipeline.ts:35`) | none in the repo | handler validation (rule details not listed here) | same as row 1 |
| 3 | Course suggestions | `m:assessment/expertise-course-suggestions.handler.ts:22` | suggested courses for skills under 80 percent | after grading (`m:assessment/expertise-results-pipeline.ts:77,91`) | none in the repo | handler validation | same as row 1 |
| 4 | Progress Check questions | `m:ai-assessment/progress-questions.handler.ts:24` | question draft (3 to 8 weekly, 6 to 15 monthly) | PM asks (`m:ai-assessment/ai-assessment.service.ts:76`) | none in the repo | handler validation (`progress-questions-result.ts`) | same as row 1; the draft shows the task state |
| 5 | Progress report | `m:ai-assessment/progress-report.handler.ts:20` | written report and verdict (70 or more is ready) | trainee submit or PM regrade (`m:ai-assessment/final-assessment.service.ts:410`) | none in the repo | handler validation (`progress-report-result.ts`) | same as row 1; the assessment shows "report writing" |
| 6 | Course outline | `m:course/course-outline.handler.ts:19` | modules and lesson titles | `POST /courses/generate` (`m:course/ai-course.service.ts:106`) | none in the repo | title up to 200 characters, description up to 1000, 1 to 8 target skills of up to 60 characters | same as row 1; cancelling an unfinished draft deletes it |
| 7 | Course lesson | `m:course/course-lesson.handler.ts:21` | one lesson (markdown) | outline saved (`m:course/course-outline.handler.ts:101`) | none in the repo | headings, 500 to 800 words, at most 2 code blocks of 15 lines, at most 3 references; references that are not `https` or do not answer within 5 seconds are dropped | same as row 1 |
| 8 | Course final assessment questions | `m:course/course-assessment.handler.ts:27` | course final questions (5 to 240 minutes) | last lesson complete (`m:course/course-assessment.service.ts:41,109`) | none in the repo | handler validation | same as row 1 |

The instruction texts the agent receives are in `m:ai-assessment/ai-assessment.prompts.ts` and the `*-instructions.ts` files; they are text, not calls. Retry rule for all rows: a task has a 30 minute lease and a rejected save can be sent again up to 3 times (`m:ai-tasks/ai-task.service.ts:19,31`).

## 6. Role and permission summary

Every route first finds the caller's workspace from the token and then reads or writes only rows of that workspace; a PM sees every user of the workspace, and a trainee sees only their own rows (examples: `m:attendance/meetings/meetings.service.ts:26-33`, `m:sprint/sprint.controller.ts:52`). R = read, W = write, `-` = no access.

| Module | PM | Trainee | Anyone (not signed in) | External agent (token) | Evidence |
|---|---|---|---|---|---|
| AUTH | R/W (create accounts, reset trainee password) | W (own password) | W (login, forgot, reset) | - | `m:identity/identity.controller.ts:69-197` |
| DIR | R/W (all users, teams, archive, feedback, Central R&D details and billing, upload and save a file of users) | R/W (own profile), R (own Central R&D details), R (peers) | - | - | `m:directory/*.controller.ts`, `m:identity/user-import/user-import.controller.ts:63,72` |
| SKILL | R/W (configure, decide retakes, suggestions) | R/W (own intake, answers, retake request) | - | W (question sets, grading, suggestions) | `m:assessment/assessment.controller.ts:48-334` |
| CRS | R/W (generate, assign, delete) | R (assigned lessons) | - | W (outline, lessons) | `m:course/course.controller.ts:51-197` |
| LRN | R (trainee roadmap) | R/W (own completion) | - | - | `m:learning/learning.controller.ts:41-70`, `m:learning/pm-learner/pm-learner.controller.ts:35` |
| PCK | R/W (create, confirm, close) | R/W (own assessments) | - | W (questions, report) | `m:ai-assessment/ai-assessment.controller.ts:29-123` |
| SPR | R/W (sheets, reports), R (trainee boards) | R/W (own tasks and submission) | - | - | `m:sprint/sprint.controller.ts:52-119`, `m:sprint/pm-sheet.controller.ts:55-119` |
| ATT | R/W (manual entry, decisions) | R/W (own leave and reconciliation requests), R (own attendance) | - | - | `m:attendance/*/*.controller.ts` |
| XP | R/W (rules, levels, badges, decisions) | R (own growth, badges, levels) | - | - | `m:growth-core/xp.controller.ts:34-119`, `m:growth-core/settings.controller.ts:17-37`, `m:growth-core/streak-badges.controller.ts:31-120` |
| ENG | R/W (quests), R (all kudos) | R/W (own kudos, preference), R (quests, leaderboard) | - | - | `m:engagement/*.controller.ts` |
| RPT | R/W (reports) | R (own live report and published versions) | - | - | `m:reports/reports.controller.ts:28-106` |
| POL | R/W (policy versions) | R (active policy) | - | - | `m:policy/policy.controller.ts:44-93` |
| DSH | R (PM dashboard) | R (own dashboard) | - | - | `m:dashboard/dashboard.controller.ts:21-36` |
| NTF | R/W (own notices, preferences) | R/W (own notices) | - | - | `m:notifications/notifications.controller.ts:36-57`, `m:notifications/notification-preferences.controller.ts:23,28` |
| AIQ | R/W (tokens, tasks) | - | - | R/W (list, claim, read, save through `/mcp`) | `m:ai-tasks/ai-task-pm.controller.ts:15-36`, `m:mcp-tokens/mcp-tokens.controller.ts:26-40`, `m:mcp/mcp.controller.ts:22` |
| SYS | - | - | R (health) | - | `api:health/health.controller.ts:14,19` |

## 7. Other parts of this project

### 7.1 MCP server and tools

The server is `POST /mcp` (stateless streamable HTTP, `m:mcp/mcp.controller.ts:22`). It is guarded by `McpHostGuard` (allowed hosts) and `McpTokenGuard` (120 requests per minute per token, `m:mcp/mcp-token.guard.ts:13`); it does not use the login guards. The agent's identity comes from the token, never from tool input. `GET` and `DELETE` answer 405.

| Tool | Role | What it does | Evidence |
|---|---|---|---|
| `list_ai_tasks` | token owner (a PM) | lists open tasks of the PM's workspace | `m:mcp/mcp.server.ts:88` |
| `claim_ai_task` | token owner | takes a task with a 30 minute lease | `m:mcp/mcp.server.ts:118` |
| `get_task_context` | token owner | returns the task input and the instruction text | `m:mcp/mcp.server.ts:141` |
| `save_task_result` | token owner | validates and saves the result, or rejects it with a reason | `m:mcp/mcp.server.ts:164` |

### 7.2 AI task queue

| Task kind | Enqueued by | Handler |
|---|---|---|
| `QUESTION_SET` | `m:assessment/assessment.service.ts:200`, `m:assessment/expertise-questions.service.ts:112` | `m:assessment/expertise-question-set.handler.ts:28` |
| `ASSESSMENT_GRADING` | `m:assessment/expertise-results-pipeline.ts:35` | `m:assessment/expertise-grading.handler.ts:19` |
| `COURSE_SUGGESTIONS` | `m:assessment/expertise-results-pipeline.ts:77,91` | `m:assessment/expertise-course-suggestions.handler.ts:22` |
| `PROGRESS_QUESTIONS` | `m:ai-assessment/ai-assessment.service.ts:76` | `m:ai-assessment/progress-questions.handler.ts:24` |
| `PROGRESS_REPORT` | `m:ai-assessment/final-assessment.service.ts:410` | `m:ai-assessment/progress-report.handler.ts:20` |
| `COURSE_OUTLINE` | `m:course/ai-course.service.ts:106` | `m:course/course-outline.handler.ts:19` |
| `COURSE_LESSON` | `m:course/course-outline.handler.ts:101` | `m:course/course-lesson.handler.ts:21` |
| `COURSE_ASSESSMENT` | `m:course/course-assessment.service.ts:41` | `m:course/course-assessment.handler.ts:27` |

Each handler registers itself at start (`registry.register(this)` in `onModuleInit`). A partial unique index and an advisory lock allow only one open task per workspace, kind and target. Events are appended to `AiTaskEvent` (`schema:2321`).

### 7.3 Command line and scripts

| Item | What it does | Evidence |
|---|---|---|
| Provision first PM | creates the first PM and workspace; needs `PROVISION_*` variables and `--yes`; refuses once any PM exists | `m:identity/cli/provision-initial-pm.ts` |
| `pnpm db:seed` | loads demo data | `apps/api/prisma/seed/seed.ts`, `apps/api/prisma.config.ts` |
| `pnpm db:seed:perf` | loads a large data set for load tests | `apps/api/prisma/seed/seed-perf.ts:181,213,264` |
| Setup and checks | local setup, migration guard, licence check, PR labels | `scripts/setup-local.sh`, `scripts/check-migrations.sh`, `scripts/check-licenses.mjs`, `scripts/pr-labels.sh` |
| Load tests | k6 scripts (13 tracked files) | `load-tests/k6/` |

### 7.4 Public APIs, webhooks and file exports

Public (no login) routes: `POST /auth/login`, `/auth/refresh` (cookie), `/auth/password/forgot`, `/auth/password/reset`, `GET /health/live`, `GET /health/ready`. No inbound or outbound webhook was found (search 11 in section 8). Files leave the system as: a user list export built in the browser (`GET /directory/export/users` returns rows), a week sheet in XLSX from the API (`GET /pm/sprint/weeks/:id/export`, `m:sprint/pm-sheet.xlsx.ts`), and the policy original PDF (`GET /policy/versions/:id/file`). Outbound HTTP calls in the API: Brevo mail, YouTube Data API, a `HEAD` check of lesson reference links (`m:course/ai-course.service.ts:406`), and the Supabase storage client.

### 7.5 Outbox

Removed by PR #69: the `OutboxEvent` table, its writes and the empty `OutboxModule` are gone. Account and password events write only the bell notice (AUTH-15, section 8, search 1).

## 8. Disabled and unverified items

**Disabled**

| Item | Reason | Evidence |
|---|---|---|
| ATT-12 ERP sync | production ERP client is an empty stub that throws "not implemented"; the sync is called only at development start; no cron, no route | `m:attendance/erp/http-erp.client.ts`, `m:attendance/sync/dev-bootstrap.service.ts`, search 4 and 5 |
| XP-14 Weekly Hackathon card | "Coming soon" placeholder, no API | `f:gamification-core/components/my-growth.tsx:144-152` |

**Searches behind these findings** (run with `git grep` over the named folders, test files, generated code and Markdown excluded unless noted)

| # | Search term | Files | Result |
|---|---|---|---|
| 1 | `outboxEvent\|OutboxEvent\|OutboxModule` in `apps/api/src` at `a1db948` (specs and Markdown excluded) | 0 | the outbox is removed |
| 2 | files under `apps/api/src/modules/outbox` at `a1db948` | 0 | the outbox module is removed |
| 3 | `dsMeeting\.`, `meetingAttendance\.(create\|upsert\|update)`, `meetingInterval\.(create\|upsert\|update)` in `apps/api/src` and `apps/api/prisma/seed` at `a1db948` | 0 | `DsMeeting` is removed; `MeetingAttendance` is still read by `m:reports/reports.aggregator.ts:128` and has no writer |
| 4 | `sync\.run\(\|erpSync\.run\(` in `apps/api/src` | 1 | only `m:attendance/sync/dev-bootstrap.service.ts` calls the ERP sync |
| 5 | `NotImplementedException` in `apps/api/src/modules/attendance` | 1 | `m:attendance/erp/http-erp.client.ts` (production client is a stub) |
| 6 | `isApproved` in `apps/api/src`, `apps/api/prisma/seed`, `apps/web/src` and `packages` at `a1db948` | 0 | the column is removed; suggestions match any course of the workspace |
| 7 | `\.(attempt\|questionSet\|rubric\|response\|integrityEvent)\.` in `apps/api/src` and `apps/api/prisma/seed` at `a1db948` | 1 | only `answer.rubric` (a JSON field) in `m:assessment/expertise-question-output.ts:108`; the models are removed |
| 8 | `SELF_DONE\|SKIPPED` in `apps/api/src` | 1 | only a comment in `m:course/module-unlock.ts:11`; no writer of the topic states |
| 9 | `verifiedModuleDailyCap`, `pmReviewMultiplier`, `engagementDropAlertPct`, `streakMilestoneDays` in `apps/api/src` at `a1db948` (each term) | 7 to 9 | each is now read where it acts: `xp/reward.service.ts` (cap, milestone), `xp/xp-review.service.ts` (multiplier), `alerts/engagement-drop-alert.service.ts` (alert) |
| 10 | `'(Leave requested\|Leave decided\|Retake decided\|Engagement drop\|Report published)'` in `apps/api/src` at `a1db948` | 5 | sent by `attendance/leave/leave.service.ts:94,151`, `assessment/assessment.service.ts:468`, `growth-core/alerts/engagement-drop-alert.service.ts:127`, `reports/reports.service.ts:314` |
| 11 | `webhook` in `apps/api/src` and `apps/web/src` | 0 | no webhook |
| 12 | `twilio\|nodemailer\|sendgrid\|firebase\|web-push\|slack` in `apps/api/src` and `apps/web/src` | 1 | only a test value in `apps/api/test/unit/modules/identity/mail.spec.ts:39`; no SMS, push or chat channel |
| 13 | `openrouter\|openai\|gemini\|groq\|ollama\|azure` (case-insensitive) in `apps/api/src` and `apps/web/src`, Markdown and specs excluded | 8 | comments only ("used to be the prompt sent to OpenRouter"); no SDK, no HTTP call; `anthropic` has 0 matches in code |
| 14 | `[^A-Za-z.]fetch\(\|axios\|undici\|https?\.request` in `apps/api/src` | 2 | `m:course/youtube.service.ts` and `m:course/ai-course.service.ts:406`; Brevo is called through `this.request` (`m:identity/mail.service.ts:103`) |
| 15 | `redis` (case-insensitive) in `apps/api/src` and `apps/web/src`, Markdown excluded | 4 | test data and a comment in `m:identity/rate-limit.ts:17`; no Redis client; `REDIS_URL` appears only in `.env.example` |
| 16 | `pdfkit\|puppeteer\|pdf-lib\|jspdf\|playwright` in `apps/api/src` and `apps/web/src` | 0 | no PDF generation; the report PDF record route was removed by PR #69 and printing is done by the browser |
| 17 | `AI_SKIP_REFERENCES` in `apps/api/src` and `apps/web/src` | 0 | listed in `.env.example`, read by no code |
| 18 | `(prisma\|tx\|db)\.integration\.` in `apps/api/src` | 1 | `m:reports/reports.aggregator.ts:79` reads; no writer |
| 19 | `middleware` in `apps/web/src` | 0 | no route middleware; protection is in `app-shell.tsx` and the API |
| 20 | file names containing fixture, mock, stub, fake in `apps/web` | 0 | no web mock (section 4.17) |

**Unverified**

| Item | What could not be confirmed |
|---|---|
| Whether any Claude agent is connected in a deployed environment | the code needs one for all 8 AI steps; no token or agent state can be seen from the code |
| Which values `ERP_PROVIDER` and `SCHEDULED_JOBS` have where the product runs | environment values were not read; stories ATT-01 and SYS-01 depend on them (`MAIL_PROVIDER`, `BREVO_API_KEY` and `YOUTUBE_API_KEY` were confirmed by E11 on 2026-12-26) |
| Exact HTTP status codes for the kudos limit failures | the limit checks are at `m:engagement/kudos/kudos.service.ts:108,117` but the error class was not traced |
| What the rule details of handlers 2, 3, 4, 5, 8 in section 5 check | the handler files were located and their registration read; the full validation lists were not read line by line |
| Whether the page text of `/privacy` matches what the product really stores | the page was found; its wording was not compared with the data model |

**README and code contradictions**

| Rule | Code enforces | README says | Same? |
|---|---|---|---|
| AI call time limit | no AI call; `60_000` is a rate-limit window (`m:ai-assessment/ai-assessment.service.ts:18`, `final-assessment.service.ts:49`) | `m:ai-assessment/README.md`: the AI call has a 60 second timeout | No |
| All Users table and Edit user | real API calls (`f:directory/api.ts`) | `f:directory/README.md:9-17`: still on the mock | No |
| Web fixtures | no fixture or mock file in `apps/web` | 10 feature READMEs describe `fixtures.ts` in a suggested layout | No |
| PM dashboard work cards | the response has users, sectors, attendance, top performers, courses, exams, sprint | dashboard README: Skill reports, Course requests, Leave requests cards | No |
| Attendance adapters | ERP client (stub) and sync; meetings come from the DS sheet Blockers column, "There is no Teams API" (`m:attendance/meetings/meetings.dto.ts:14`) | `m:attendance/README.md`: ERP and Teams attendance adapters and sync | No |
| Notice example "Leave decided" | sent by `m:attendance/leave/leave.service.ts:151` | `m:notifications/README.md:16` uses it as the example | Yes |
| Background jobs | four jobs in `api:scheduler`; ERP sync not scheduled | `apps/api/README.md:39`: the API runs four jobs itself; ERP sync not scheduled | Yes |
| `REDIS_URL` | no code reads Redis | `apps/api/README.md`: "background jobs (coming later)"; jobs actually run in the API process | Partly |
| XP rule fields | all five change behaviour (XP-06, XP-15 to XP-17) | `m:growth-core/README.md` describes each rule | Yes |

## 9. What I verified and what I did not

**Read in full or near full**
- `api:app.module.ts`, `api:scheduler/scheduled-jobs.service.ts`, `m:identity/identity.controller.ts`, the guards and decorators, `m:identity/rate-limit.ts`, `m:identity/auth-events.ts`, `m:identity/mail.service.ts` and `mail-config.ts`
- `m:mcp/mcp.server.ts`, `m:mcp/mcp.controller.ts`, `m:mcp-tokens/mcp-tokens.service.ts`, `m:ai-tasks/ai-task.service.ts`, `m:ai-tasks/ai-task-pm.controller.ts`
- the controllers listed in section 3 (route, role and line), `m:attendance/meetings/meetings.service.ts`, `m:attendance/leave/leave.service.ts` (rules), `m:dashboard/dashboard.service.ts` (the parts quoted), `m:policy/policy.config.ts`
- `web:lib/api-client.ts`, `f:shell/components/app-shell.tsx`, and every feature `api.ts` file in `apps/web/src/features`

- Revision 2, at `7fda055` (PR #70): `m:identity/rate-limit.ts` (`AuthRateLimitStore`), `m:identity/guards/rate-limit.guard.ts`, `api:scheduler/scheduled-jobs.service.ts`, `api:scheduler/scheduled-jobs.config.ts`, `apps/api/README.md` (jobs section)
- Revision 2, at `a1db948`: `m:identity/account-notices.ts`, `m:assessment/expertise-course-suggestions.handler.ts` (course match), `m:growth-core/xp/reward.service.ts` (cap and milestone parts), `m:growth-core/xp/xp-review.service.ts`, `m:growth-core/xp/review-multiplier.ts`, `m:growth-core/alerts/engagement-drop-alert.service.ts`, `m:reports/reports.controller.ts`, the publish part of `m:reports/reports.service.ts`, `m:attendance/leave/leave.service.ts` (notices), the retake notice part of `m:assessment/assessment.service.ts`, `contracts:notifications/index.ts`, `m:growth-core/xp/xp-rules.defaults.ts`, and the schema models dropped by migration `20261226145800_finish_partial_stories`

- Revision 9, at `44a2076`: `f:attendance/pages/ErpPage.tsx`, `f:attendance/erp-tab.ts`, `f:attendance/pages/PmAttendancePage.tsx` (the same rule on the PM page), `f:dashboard/pages/TraineeDashboardPage.tsx` (the link "View Attendance History"), `m:attendance/leave/leave.service.ts` (the two notice links, lines 38-39) and the test `erp-page.test.tsx`, which was run
- Revision 8, at `b5ca6e7` plus the monthly upload screen PR: `f:directory/components/upload-users-dialog.tsx`, `f:directory/components/upload-users-table.tsx`, `f:directory/components/upload-users-sections.tsx`, `f:directory/components/incomplete-mark.tsx`, `f:directory/components/users-table.tsx`, `f:directory/components/edit-user-dialog.tsx`, `f:directory/components/archive-user-dialog.tsx`, `f:directory/pages/UserProfilePage.tsx`, `f:directory/user-import.ts`, `f:directory/user-import-flow.ts`, `f:directory/incomplete.ts`, `f:directory/archive-reasons.ts`, `f:directory/api.ts` (the two upload calls) (written with the PR and read back with their tests); `contracts:identity/user-import.ts` and `contracts:directory/auto-filled.ts` were read, not changed
- Revision 7, at `ae72406` plus the monthly sync PR: `m:identity/user-import/*` (the checker, service, DTOs and controller, written with the PR and read back with their tests), `m:directory/user-archive-write.ts`, `m:directory/user-archive.service.ts`, `m:directory/user-edit.service.ts`, `m:directory/directory.service.ts`, `m:directory/user-profile.service.ts`, `contracts:identity/user-import.ts`, `contracts:directory/auto-filled.ts`, `schema:` (`User.autoFilledFields`) and migration `20261230133052_user_auto_filled_fields`
- Revision 6, at `4bd21bb` plus the screen PR: `f:directory/components/upload-users-dialog.tsx`, `f:directory/components/upload-users-table.tsx`, `f:directory/components/users-page-actions.tsx`, `f:directory/user-import.ts`, `f:directory/user-import-flow.ts`, `f:directory/api.ts` (the two upload calls), `f:directory/pages/UsersPage.tsx` (written with the PR and read back with its tests), `web:lib/api-client.ts` (`keepRows`), `web:components/ui/dialog.tsx` (`size="full"`)
- Revision 5, at `c08263c` plus the upload PR: `m:identity/user-import/*` (written with the PR and read back with its tests), `m:identity/account-provisioning.service.ts` (Add user, shared mail text), `m:identity/account-notices.ts`, `api:config/configure-app.ts` (the 5 MB JSON limit on the save route only), `contracts:identity/user-import.ts`

**Skimmed or only grepped**
- the service files of assessment, ai-assessment, course, learning, sprint, growth-core, engagement and reports (rules quoted from the lines cited, not every branch)
- the AI task handlers (registration and enqueue callers read; full validation lists not)
- the web pages (found by their imports and API calls, not every component)
- `packages/contracts/src` (only the files quoted), `schema:` (only the models named), seed scripts (names and writers), CI workflow (job names), `load-tests/k6/` (file names), the READMEs compared in section 8

**Not checked**
- runtime behaviour: for Revisions 1 and 2 nothing was started, built or tested, and no database or external service was called; in Revisions 3 to 8 only the code of those PRs was run (their tests, on a local test database; for Revision 5 also a timing of 1,000 and 5,000 made-up rows against the local development database; for Revision 6 also the dialog by hand in a browser against the local API and development database, with a made-up file of 5 rows that was removed afterwards, with account emails switched off; for Revision 7 also the migration on the local development and test databases, the seed script on the development database, and a timing of 1,000 made-up rows against the local test database; for Revision 8 also the new dialog by hand in a browser against the local API and development database, with made-up files of two "months" of Central RND users that were removed afterwards, with account emails switched off), Revision 9 (documents only) ran just the test `erp-page.test.tsx` of the page it describes, and no external service was called
- environment values; variable names looked at in code and `.env.example`: `DATABASE_URL`, `DIRECT_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MAIL_PROVIDER`, `BREVO_API_KEY`, `MAIL_FROM`, `WEB_APP_URL`, `WEB_ORIGIN`, `YOUTUBE_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET_NAME`, `LESSON_STORAGE`, `ERP_PROVIDER`, `ERP_DUMMY_MODE`, `ATTENDANCE_DUMMY_BOOT`, `SCHEDULED_JOBS`, `ASSESSMENT_SWEEP_CRON`, `ARCHIVE_DEPARTED_CRON`, `NIGHTLY_GROWTH_CRON`, `MCP_ALLOWED_HOSTS`, `IDENTITY_EXPOSE_DEV_TOKENS`, `AI_DEV_SMALL`, `TRUST_PROXY`, `POLICY_*`, `AUTH_RATE_LIMIT_*`, `NEXT_PUBLIC_API_URL`, `API_ORIGIN`
- external services: Brevo, YouTube Data API, Supabase Storage, and any Claude agent
- CI and deployment: the workflow job names were read; hosting, the database host and the deployed configuration were not




