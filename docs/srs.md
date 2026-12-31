# BS23 MCP pilot: Software Requirements Specification (SRS)

Dec 31, 2026 · @ISFAK

## Front matter

This SRS states, as testable requirements, how the MCP pilot behaves today: `develop` at commit `44a2076` (PR #83), released as v2.0.0. It follows ISO/IEC/IEEE 29148:2018 and turns the user stories in [docs/user-story-flows.md](user-story-flows.md) and the goals of the [PRD](prd.md) into requirements.

| Field | Value |
| --- | --- |
| System | BS23 Training Workspace, MCP pilot (repository `bs23-training-team/bs23-training-workspace-mcp`) |
| Version | 2.2 |
| Status | In review |
| Author | ISFAK (DevOps and team lead) |
| Approvers | Owner |
| Source of truth | The code at `44a2076` (PR #83), released as v2.0.0; where code and an older document differ, this SRS follows the code |

| Version | Date | Author | Change |
| --- | --- | --- | --- |
| 1.0 | 2026-12-26 | ISFAK | First complete version, written from the code after PR #67 |
| 1.1 | 2026-12-26 | ISFAK | PR #68 (leave and retake notices; unused notices and appeals removed) and PR #69 (four XP rules, published reports for trainees, dead parts removed); FR-SPR-006 retired; FR-ASM-015, FR-GRW-011 to FR-GRW-014 and FR-RPT-007 added |
| 1.2 | 2026-12-28 | ISFAK | PR #70: sign-in rate-limit counters in the database (FR-AUTH-004), nightly counter cleanup (FR-JOB-006 added) |
| 1.3 | 2026-12-28 | ISFAK | Moved into the repository as `docs/srs.md`; the traceability matrix (4.1) now uses the story IDs of `docs/user-story-flows.md`; FR-DIR-009 corrected to the code (peers of the same resource type, not of the same team) |
| 1.4 | 2026-12-30 | ISFAK | Central R&D details on users: FR-DIR-010 to FR-DIR-014 added (seven stored fields, the Central R&D view of All Users, Change billing, the user reads their own details, export columns and formula guard); FR-AUTH-009, FR-DIR-003 and FR-JOB-002 changed because the departure date of a Central R&D user is optional; DIR-15 to DIR-17 added to the traceability matrix |
| 1.5 | 2026-12-30 | ISFAK | Follow-up to PR #73, matching the PM's Central R&D file: Planned Status added as a stored optional text and Duration (Days) calculated from the non-billed date in Asia/Dhaka and never stored (the stored `duration` text is dropped); FR-DIR-010, FR-DIR-011 and FR-DIR-014 changed (FR-DIR-012 and FR-DIR-013 only follow the new names and the calculated number); the column names are those of the file; the XLSX export no longer adds a leading apostrophe because every value is a plain string cell |
| 1.6 | 2026-12-30 | ISFAK | The server side of the user upload (the screen comes in the next PR): FR-DIR-015 (reading the file), FR-DIR-016 (checking the rows) and FR-DIR-017 (saving the rows, the account emails and the answer) added; IF-002 now also names the multipart upload; DIR-18 and DIR-19 added to the traceability matrix; ADR-0017 records the decisions |
| 1.7 | 2026-12-30 | ISFAK | The screen of the user upload (Upload users on All Users): it shows the checks of FR-DIR-015 and FR-DIR-016 (summary, unknown and ignored columns, the rows and columns with problems, fixed in place, Fill all empty) and sends the rows of FR-DIR-017 (every row, one save, the answer with the users whose account email failed); no requirement text changed; the web tests were added to the "Verified by" of FR-DIR-015 to FR-DIR-017 and to DIR-18 and DIR-19 in the traceability matrix |
| 1.8 | 2026-12-30 | ISFAK | The user upload becomes a monthly sync of one user type (the API; the screen comes in the next PR): FR-DIR-015 (an optional `userType` next to the file), FR-DIR-016 (checking: only an Employee ID, a name, an email and, for a new user who is not Central R&D, a departure date block a new row; everything else is a warning, a default or a skipped row) and FR-DIR-017 (saving: `userType`, `decision`, `archive`, and the answer with `skipped` and `archived`) changed; FR-DIR-018 (the missing users and archiving them in the same save) and FR-DIR-019 (the defaults, `autoFilledFields` and the incomplete mark that Edit user clears) added; FR-DIR-003 notes that Edit user empties the mark; DIR-18 and DIR-19 changed and DIR-20 added to the traceability matrix; the 173 user stories became 174; ADR-0018 records the decisions |
| 1.9 | 2026-12-30 | ISFAK | The screen of the monthly user upload and the Incomplete mark (web only: no API, contract or schema change). Sentences about the screen were added to FR-DIR-015 (the user type is chosen before the file and sent with it), FR-DIR-016 (the four sections, red and yellow cells, Add or Skip, 50 rows at a time), FR-DIR-017 (what the screen sends, when Save is disabled, how a 400 and the result are shown), FR-DIR-018 (Keep or Archive, the reason and the prefilled note) and FR-DIR-019 (the Incomplete badge, the profile note and the amber fields of Edit user); the web tests were added to the "Verified by" of FR-DIR-018 and FR-DIR-019 and to DIR-01 to DIR-03 and DIR-18 to DIR-20 in the traceability matrix; no requirement of the API changed |
| 2.0 | 2026-12-31 | ISFAK | Error reports of the API (Sentry): NFR-OBS-001 added (on only when `SENTRY_DSN` is set; only unexpected 5xx errors; no request body, cookies, headers, query string, user or real address). The privacy page lists Sentry. Also in this release, with no requirement text changed: the user upload names an archive refusal with a code (FR-DIR-017), refuses an .xlsx that unpacks to more than 50 MB or 1,000 entries (FR-DIR-015) and the trainee's leave notice opens the leave part of the page |
| 2.1 | 2026-12-31 | ISFAK | The hosted pilot holds real staff data (since December 2026): every statement that hosted environments hold demo data only is replaced (sections 1.2, 3.6, 5.1 and 5.2), and the open issues list the status of each entry criterion for real data. No requirement text changed. Also: the LICENSE decided, Redis removed from local Docker, the environment variables listed in `docs/environment.md`, and a restore procedure in `docs/operations.md` |
| 2.2 | 2026-12-31 | ISFAK | The SRS now describes `develop` at `44a2076` (PR #83), released as v2.0.0. FR-ATT-001 gained one sentence: the trainee page ERP opens the part named in `?tab=` (`leave`, `erp` or `reconciliation`; the leave part when there is none), added in PR #79, and its test `erp-page.test.tsx` is named in "Verified by"; ATT-01 is traced to FR-ATT-001 as well in the traceability matrix. Every test file named in "Verified by" and in the matrix was checked against the repository after the tests moved into `apps/api/test` and `apps/web/test` (PR #83): all 145 different file names exist, and a name is a file name, so the move changed no row. No other requirement changed |

## 1. Introduction

### 1.1 Purpose

This SRS lets developers build and change the pilot, lets QA test it, and lets the Owner sign it off. Every requirement has an ID, a priority and a verification method.

### 1.2 Scope

The system is a web application for BS23 L&D trainee programmes: accounts and directory, skill assessment, AI-generated courses and a learning roadmap, course finals and progress checks, the daily sprint and DS sheet, attendance and leave, growth and engagement (XP, levels, badges, streaks, kudos, leaderboard, quests), notifications, the training policy, reports and dashboards. All AI work is queued as AI tasks and done by the PM’s own AI agent over the Model Context Protocol (MCP). The server holds no LLM key.

Out of scope: ERP and Microsoft Teams attendance (not connected), a consent screen, alerting on error reports and a mobile app. The hosted pilot has held real staff data since December 2026; the entry criteria for real data are in the PRD (section 12) and their status is in 5.2.

### 1.3 Product overview

- **Users:** trainees (role `USER`) and PMs (role `PM`) of one workspace; each PM’s AI agent acts through that PM’s MCP token.
- **Parts:** a Next.js 16 web app on Vercel; a NestJS 12 API on Render; PostgreSQL on Neon through Prisma 7; shared types in `packages/contracts`; a pnpm and Turborepo monorepo.
- **AI loop:** a feature queues an AI task; the agent lists and claims it (30-minute lease), reads its context, and saves a result; the server validates the result, and after 3 failed attempts the task fails and PMs are told.
- **Modules:** identity, directory, assessment, ai-assessment, course, learning, sprint, attendance, growth-core, engagement, notifications, policy, reports, dashboard, ai-tasks, mcp, mcp-tokens, outbox, health and the scheduler.

### 1.4 Definitions, acronyms and abbreviations

| Term | Meaning |
| --- | --- |
| MCP | Model Context Protocol: the protocol an AI agent uses to call the app’s tools |
| AI task | A queued unit of AI work (kinds: QUESTION\_SET, ASSESSMENT\_GRADING, COURSE\_SUGGESTIONS, COURSE\_OUTLINE, COURSE\_LESSON, COURSE\_ASSESSMENT, PROGRESS\_QUESTIONS, PROGRESS\_REPORT) |
| Lease | The 30 minutes an agent holds a claimed task before it can be claimed again |
| PM | Project manager in L\&D; also the sign-in role `PM` |
| Trainee | A learner; sign-in role `USER` |
| DS sheet | The PM’s daily standup sheet: Yesterday, Hours, Today, Blockers and Plan per trainee per day |
| Sprint | A trainee’s daily task list and its submission |
| XP | Experience points; statuses PENDING, AWARDED, HELD, REJECTED, REVERSED |
| Streak | Consecutive working days with an on-time sprint; Friday and Saturday are the weekend |
| Freeze | A day that does not break a streak: approved leave, a holiday or a PM freeze |
| Org time | Asia/Dhaka, UTC+6 all year |
| EARS | Easy Approach to Requirements Syntax |
| MoSCoW | Must, Should, Could, Won’t priorities |

## 2. References

| Reference | What it gives |
| --- | --- |
| [ISO/IEC/IEEE 29148:2018](https://www.iso.org/standard/72089.html) | The structure and the quality rules of this SRS |
| [PRD](prd.md) | The problem, goals, scope and success metrics |
| [User stories and flows](user-story-flows.md) | The 174 user stories these requirements come from, with a flow diagram per module |
| [Architecture decisions](adr/README.md) | Why the main design choices were made |
| Delivery pack (kept by the maintainers as a Claude Doc, not in the repository) | Handover, runbook, smoke checklist, demo script and known limitations |
| Production readiness checklist (kept by the maintainers as a Claude Doc) | The status of 62 common production problems |
| Diff report (kept by the maintainers as a Claude Doc) | What changed from the main project (OpenRouter) to the pilot |
| `docs/architecture.md`, `docs/setup.md`, `docs/web-api-integration.md` | Architecture rules, setup and deploy checklist, how the web calls the API |
| `apps/api/prisma/schema/` and its README | The data model and its constraints |
| [Model Context Protocol](https://modelcontextprotocol.io) | The protocol of the `/mcp` endpoint |

## 3. Specific requirements

### 3.1 External interfaces

| ID | Interface | Requirement | Priority |
| --- | --- | --- | --- |
| IF-001 | Web user interface | The web app shall serve every trainee and PM screen over HTTPS and call the API only through its own `/api` path, which Vercel rewrites to the API host. | Must |
| IF-002 | HTTP API | The API shall accept JSON over HTTPS (and, for the user upload only, one multipart file), take identity only from the signed-in session (never from request headers that name a user), and answer errors with a status code and a message. | Must |
| IF-003 | Session cookies | The API shall keep the access and refresh tokens in HttpOnly, Secure cookies, and shall require the `x-requested-with` header on cookie-authenticated writes. | Must |
| IF-004 | MCP endpoint | The API shall expose `POST /mcp` as stateless Streamable HTTP with four tools (`list_ai_tasks`, `claim_ai_task`, `get_task_context`, `save_task_result`), accept only a PM’s MCP bearer token (an app session is refused), and answer 405 to any other method. | Must |
| IF-005 | Database | The API shall store all data in PostgreSQL through Prisma, and every schema change shall be a Prisma migration applied with `prisma migrate deploy` during the Render build. | Must |
| IF-006 | Email | The API shall send credential and reset emails through Brevo when `MAIL_PROVIDER=brevo`; with `disabled` it shall send none. | Should |
| IF-007 | Lesson storage | The API shall store lesson files in Supabase storage in production and shall refuse to start in production with `LESSON_STORAGE=local`. | Must |
| IF-008 | ERP attendance | The API shall offer `GET /attendance/erp` through an ERP client interface; in this release the HTTP client is a stub that answers “ERP API is not connected”, and the sample client refuses `NODE_ENV=production`. | Won’t (this release) |
| IF-009 | Health checks | The API shall answer `GET /health/live` (process up) and `GET /health/ready` (database reachable, 503 if not) without sign-in. | Must |

### 3.2 Functional requirements

IDs use `FR-<MODULE>-001` with three digits. The “Old ID” column gives the earlier PRD or SRS ID that the code still cites, where one exists. Priority uses MoSCoW. “Verified by” names the automated test that checks the behaviour today, by file name without the folder (API unit tests are in `apps/api/test/unit/modules/<module>/`, tests that need the database in `apps/api/test/e2e/`, web tests in `apps/web/test/features/<feature>/`, where the folder follows the path of the file under `src/`); “Demo” means a manual check in the smoke checklist.

#### 3.2.1 Identity and access (FR-AUTH)

| ID | Requirement | Priority | Old ID | Verified by |
| --- | --- | --- | --- | --- |
| FR-AUTH-001 | When a user signs in with a valid id and password, the system shall start a session and set the access and refresh cookies. | Must |  | `identity-auth.spec.ts`, `real-login.e2e-spec.ts` |
| FR-AUTH-002 | The system shall end an access token after 15 minutes and a session after 7 days, or 30 days when “remember me” is chosen. | Must | FR-AUTH-01 | `identity-auth.spec.ts` |
| FR-AUTH-003 | When the refresh token is used, the system shall issue a new one and treat a reuse of the old one after a 30-second grace as theft, ending all of that account’s sessions. | Must |  | `auth-refresh-grace.e2e-spec.ts`, `refresh-grace.spec.ts` |
| FR-AUTH-004 | If one account gets 10 sign-in attempts within 15 minutes, or one IP gets 50, then the system shall answer 429 until the window passes. The counters shall be kept in the database, so they survive an API restart and are shared by every API instance; there is no account lockout. | Must |  | `rate-limit.spec.ts`, `auth-rate-limit-db.e2e-spec.ts` |
| FR-AUTH-005 | The system shall store passwords only as salted scrypt hashes and accept passwords of 8 to 128 characters. | Must | FR-AUTH-07 | `password.spec.ts` |
| FR-AUTH-006 | While an account carries a temporary password, the system shall allow only the routes marked for it (such as the password change and sign-out) until the password is changed. | Must | FR-AUTH-03 | `account.spec.ts`, `account-provisioning.spec.ts` |
| FR-AUTH-007 | When a user asks for a password reset, the system shall email a link that works once, expires after 30 minutes and is refused for archived accounts. | Must | FR-AUTH-04 | `account-password-reset.spec.ts`, `identity-recovery.spec.ts` |
| FR-AUTH-008 | The system shall limit forgot-password requests to 10 per account per hour and reset requests to 10 per IP per hour. | Must |  | `rate-limit.spec.ts` |
| FR-AUTH-009 | When a PM creates a trainee or PM account, the system shall set a temporary password and tell the PM whether the credentials email was sent. For a user whose resource type is Central RND the departure date may be left out (the user then has none), and the seven Central R&D details (FR-DIR-010) may be sent, all optional; for every other resource type the departure date is required. | Must | FR-AUTH-08, FR-DIR-04, FR-DIR-09 | `account-provisioning.spec.ts`, `create-trainee.dto.spec.ts`, `directory-central-rnd.e2e-spec.ts` |
| FR-AUTH-010 | When a PM resets a trainee’s password, the system shall show a one-time temporary password once, require a change at the next sign-in and end the trainee’s open sessions. | Should |  | `auth-pm-reset-password.e2e-spec.ts` |
| FR-AUTH-011 | When a user signs out, changes the password or completes a reset, the system shall end the related sessions. | Must | US-06 | `identity-auth.spec.ts`, `identity-cookies.spec.ts` |
| FR-AUTH-012 | The system shall allow each route only to the roles it names (`PM`, `USER`) and only within the caller’s workspace. | Must | DS-02.5 | `security.spec.ts`, `read-routes.e2e-spec.ts` |
| FR-AUTH-013 | If the JWT secret is shorter than 32 characters, then the API shall refuse to start. | Must |  | `jwt-config.spec.ts` |

#### 3.2.2 Directory and profiles (FR-DIR)

| ID | Requirement | Priority | Old ID | Verified by |
| --- | --- | --- | --- | --- |
| FR-DIR-001 | The system shall show a PM every active user of the PM’s workspace in the user list. | Must | FR-ROLE-02, FR-DIR-01 (deviation: the PRD limited it to the PM’s teams) | `directory-list.e2e-spec.ts` |
| FR-DIR-002 | When a PM searches, the system shall match users by name or user id, never by email, and the header search shall include archived users. | Must | FR-DIR-02, FR-DIR-10 | `search.service.spec.ts`, `directory-search-wildcards.e2e-spec.ts` |
| FR-DIR-003 | When a PM adds or edits a user, the system shall require every field except resource and accept only team ids of the same workspace. The departure date is optional for a user whose resource type is Central RND (a Central R&D user may have none); for every other resource type it stays required, and a Central R&D user who is changed to another resource type needs one (400 “Choose a departure date.”). When a PM saves Edit user, the system shall also empty the list of fields a user upload filled with a default (FR-DIR-019). | Must | FR-DIR-03, FR-DIR-04 | `directory-manage.e2e-spec.ts`, `user-edit.service.spec.ts`, `directory-central-rnd.e2e-spec.ts` |
| FR-DIR-004 | The system shall let a PM create, rename and delete teams, with team names of at most 100 characters. | Must |  | `directory-manage.e2e-spec.ts` |
| FR-DIR-005 | When a PM archives a user, the system shall refuse that user’s sign-in and further requests until a PM activates the user again. | Must |  | `user-archive.service.spec.ts`, `directory-manage.e2e-spec.ts` |
| FR-DIR-006 | The system shall let a user change only their own display name, bio and photo, with a photo of at most 60 KB. | Could | FR-PRF-01 | `my-directory.service.spec.ts`, `photo-data-url.spec.ts` |
| FR-DIR-007 | When a PM saves feedback on a trainee, the system shall keep it as a new version of at most 5,000 characters. | Should |  | `feedback.service.spec.ts` |
| FR-DIR-008 | The system shall let a PM export the user list as a file. | Should |  | `export.service.spec.ts` |
| FR-DIR-009 | The system shall show a trainee the other active users of their workspace with the same resource type, never themself. | Could |  | `directory-peers.e2e-spec.ts` |
| FR-DIR-010 | The system shall store seven Central R&D details for a user, exactly as a PM writes them (spaces at both ends are cut, an empty value is saved as not set, there are no fixed lists): Expertise up to 200 characters, Bill Type, SBU, Planned Status and Yrs of Experience up to 100 characters each, Note up to 2,000 characters, and Non-Billed Date as a date (`YYYY-MM-DD`). Planned Status is free text with no fixed list. It shall refuse a longer value, a value that is not text, and a date that is not a real date (400). A PM may set them when adding a user (all optional) and when editing a user; Employee ID is the existing User ID. Duration (Days) is not one of the stored details: the system shall calculate it as the whole number of days from the Non-Billed Date to today in Asia/Dhaka (0 for today, none when there is no date or the date is in the future) and never store it, so every list, profile, own profile and export row gives the same number, and a request that carries it or the old stored duration is ignored. | Must |  | `central-rnd-details.spec.ts`, `create-trainee.dto.spec.ts`, `account-provisioning.spec.ts`, `user-edit.service.spec.ts`, `user-profile.service.spec.ts`, `directory.service.spec.ts`, `export.service.spec.ts`, `my-directory.service.spec.ts`, `directory-central-rnd.e2e-spec.ts` |
| FR-DIR-011 | When a PM filters the user list by the resource type Central RND, the system shall show for each user Employee ID, Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Duration (Days), Yrs of Experience, Note and Actions (view profile, edit, archive, change billing), with "Not set" for an empty value; filter by Bill Type and by SBU (one plain value each, upper and lower case ignored, `_` and `%` taken as written); and sort by Bill Type or SBU in either direction, with empty values last and the name and User ID as tie-breakers (the default order is by name). `GET /directory/users/central-rnd-values` shall give a PM the sorted, distinct, non-empty Bill Type and SBU values of the active Central R&D users of the workspace for the two filters. | Must |  | `directory.service.spec.ts`, `directory.controller.spec.ts`, `directory-central-rnd.e2e-spec.ts`, `central-rnd.test.ts`, `central-rnd-view.test.tsx` |
| FR-DIR-012 | When a PM changes the billing of a user (`PATCH /directory/users/:userId/billing`), the system shall change only Bill Type and Non-Billed Date (Duration (Days) follows the date), leave every other field as it was, and answer the updated profile. It shall answer 404 for a user of another workspace and refuse any caller who is not a PM. | Must |  | `user-edit.service.spec.ts`, `user-edit.controller.spec.ts`, `directory-central-rnd.e2e-spec.ts`, `central-rnd.test.ts`, `central-rnd-view.test.tsx` |
| FR-DIR-013 | The system shall show a user their own Central R&D details and Duration (Days) (`GET /directory/me`) and shall not let the user change them: `PUT /directory/me` changes only the display name and the bio. | Must |  | `my-directory.service.spec.ts`, `my-directory.controller.spec.ts`, `directory-central-rnd.e2e-spec.ts`, `central-rnd-view.test.tsx` |
| FR-DIR-014 | The export of the user list shall always include the columns Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Duration (Days), Yrs of Experience and Note, and every value shall be written as a plain string cell exactly as saved (the number of days as its text), with no apostrophe added, so that a value that starts with `=`, `+`, `-` or `@` is read as text and never as a formula. | Should |  | `export.service.spec.ts`, `export-sheet.test.ts`, `directory-central-rnd.e2e-spec.ts` |
| FR-DIR-015 | When a PM sends a file to `POST /auth/accounts/imports/preview` (multipart field `file`), the system shall read it and answer every row with its problems and save nothing. It shall accept only an .xlsx or .csv file, judged by the extension and by the content (an .xlsx must be a zip file, a .csv must be text), and answer 400 "Upload an .xlsx or .csv file." for any other file and 413 "The file is larger than 5 MB." for a file over 5 MB. It shall read the first worksheet of an .xlsx and, for a .csv, a comma-separated text with a leading byte order mark removed; take the first non-empty row as the headings; skip empty rows; trim every cell; read a number cell as its text and a date cell as `YYYY-MM-DD`; and read a date written as `YYYY-MM-DD`, `DD/MM/YYYY`, `D/M/YYYY` or `DD-MM-YYYY`. A heading matches by its letters and digits in lower case (so `Employee ID`, `employee_id` and `EMPLOYEE ID` are the same) against these names: Employee ID, User ID or ID; Employee Name or Name; Email or Email Address; Position; Attendance Mode or Attendance; User Type, Resource or Resource Type; Onboarding Date, Onboard Date or Joining Date; Departure Date; Teams or Team; Expertise; Bill Type; Non-Billed Date or Non-billed Since; SBU; Planned Status; Yrs of Experience, Years of Experience or Experience; Note or Notes. Duration (Days) and Duration shall be ignored because the system calculates them, any other heading shall be reported as unknown and its cells ignored, and the answer shall list the matched, the unknown and the ignored headings. A file with no Employee ID column, with no text at all, or with two headings that fill the same field shall be answered 400 with a message that names the problem. A value for position, attendance mode or user type shall match the saved value or its label by letters and digits (Full Stack, full-stack and FULLSTACK are the same); Other is not accepted from a file. Teams are a comma-separated list of names of the workspace's active teams. The request may also carry the optional multipart field `userType` (`TRAINEE`, `CENTRAL_RND`, `INDUSTRIAL_ATTACHMENT` or `SBU`; an empty field means none, any other value is answered 400): with it an empty User Type cell means that type and the answer lists the missing users (FR-DIR-018); without it an empty User Type cell means a trainee and the answer has no missing list. The Upload users screen shall make the PM choose the user type of the file (Central RND, Trainee, Industrial Attachment or SBU, with none preselected) before the file, and send it as the field `userType` with the file. | Must |  | `file-reader.spec.ts`, `values.spec.ts`, `user-import.controller.spec.ts`, `user-import.e2e-spec.ts`, web: `user-import-api.test.ts`, `user-import.test.ts`, `upload-users-dialog.test.tsx`, `api-client.test.ts` |
| FR-DIR-016 | The system shall check every row of an upload, in the preview and again on save, with the same rules, and answer for each row its row number, its action (create, update or skip), the understood values, the list of errors and the list of warnings, each naming its field, and the fields that got a default (FR-DIR-019). A row is matched to a user by Employee ID only: an ID of the PM's workspace is an update and an unused ID is a new user. A row with no Employee ID, an archived user, or an ID used by a PM or by a user of another workspace shall be skipped (action skip) with the reason as a warning ("This ID is already used. This row is skipped." shows nothing about the other account), and a skipped row shall never be saved. **Only these block a new row (errors):** an Employee ID of the form `BS` and four digits; a name of at most 120 characters; an email that is valid and not used by any account; for a user who is not Central RND, a departure date that follows the onboarding date and today; an Employee ID or an email that appears twice in the file. A repeated Employee ID is also an error on an update row. **Everything else is a warning and never blocks:** a value that cannot be read, or breaks a rule, shall be treated as empty (a new user gets the default and the warning says so); on an update the value shall not be applied and the warning shall say which, and the email rules (invalid, used) keep the current email. The rules of Edit user still apply to an update (a user who stops being Central RND needs a departure date, the departure date must follow the onboarding date, a custom position cannot be set from a file). An update shall change only the cells that are filled: an empty cell shall keep the saved value and never clear it. A team named in the file shall be joined only when the user has not left it, and the upload shall never remove a user from a team or clear a Central R&D detail. The Central R&D details shall follow the limits of FR-DIR-010. The Upload users screen shall show the answer in four sections, each with its count in the heading: New users (one row each with Add or Skip, Add by default, and Add all and Skip all; a red cell with the error as text for an error, which blocks only a row set to Add; a yellow cell with the warning as text, or "Will be: Other (Not set)", "Will be: Physical" or "Will be:" the upload day as DD/MM/YYYY for an empty position, attendance mode or onboarding date; a row set to Skip is grey and not checked), Existing users (closed at first: what changes, current value to new value, each warning, and "keep current" for an empty cell), Not in this file (FR-DIR-018) and Skipped by the system (closed at first: the reason of each row), and shall show 50 rows of a section with "Show 50 more". Every control shall have a label, every error and warning shall be linked to its cell and written as text as well as coloured, and Add or Skip and Keep or Archive shall be radio buttons. | Must |  | `row-checker.spec.ts`, `user-import.service.spec.ts`, `user-import.e2e-spec.ts`, web: `user-import.test.ts`, `upload-users-dialog.test.tsx` |
| FR-DIR-017 | When a PM sends the rows to `POST /auth/accounts/imports` (a JSON body of at least one row; this route alone accepts a body up to 5 MB), the system shall check every row again and, if any row has an error, answer 400 with `{rows:[{rowNumber, errors}]}` and write nothing; warnings never stop a save. A row may carry `decision` `add` (the default) or `skip`; a skipped row is not checked and not saved. The body may carry the optional `userType` (FR-DIR-015) and `archive` (FR-DIR-018); every new field is optional and a request with only `rows` behaves as before. Otherwise it shall generate a temporary password for each new user on the server and hash it before the transaction, then in one database transaction (timeout 120 s) take the same per-ID lock as Add user, check the rows again and answer 409 naming the row if a row changed in the meantime, create each new user exactly as Add user does (owner and workspace from the signed-in PM, a password change required at first sign-in, the team memberships, the credential and the "Your account was created" notice, and the defaults and `autoFilledFields` of FR-DIR-019) and update each existing user, then archive the users of FR-DIR-018; if any write fails nothing shall be saved, the archives included. After the commit it shall send each new user the Add user account email at most 5 at a time; a mail that fails shall never undo the save and shall be reported. It shall answer 201 `{created, updated, skipped, archived, emailNotSent:[{userId, name}]}` and write one log line that holds only the four counts, the PM and the workspace. A temporary password shall never be returned in an answer, written to a log, put in an error, a notice or an event. Only a PM may use either route (403 for a trainee, 401 without sign-in) and the save route shall share the account-creation rate limit of Add user. The Upload users screen shall send `decision` on every new row, `userType` always and `archive` only when a user is set to Archive; shall disable Save only while a row set to Add has an empty Employee ID, name, email or (for a user type other than Central RND) departure date, or while archives are chosen without a note; shall name what Save will do ("Save: add 18, update 40, archive 2") and show the skip counts next to it; shall put the errors of a 400 with rows back on their rows and show the message of a 400 about an archive target above the section Not in this file; and shall show "Added X, updated Y, skipped Z, archived W." and the users whose account email was not sent after a save. | Must |  | `user-import.service.spec.ts`, `user-import.controller.spec.ts`, `user-import.e2e-spec.ts`, web: `user-import-api.test.ts`, `user-import.test.ts`, `upload-users-dialog.test.tsx`, `users-page-upload.test.tsx`, `dialog.test.tsx` |
| FR-DIR-018 | When the preview of FR-DIR-015 has a `userType`, the system shall answer `missing`: the active users of the PM's workspace whose resource is that type and whose Employee ID is not in the file (user ID, name, email, bill type, SBU and non-billed date, ordered by user ID); a user of another type, an archived user and a user of another workspace shall never be listed, and looking shall change nothing. When the save has a `userType` and an `archive` (`userIds`, a `reason` from the Archive user list and a required `note` of at most 500 characters), every listed ID shall be an active user of that workspace of that type that is not in the file, otherwise the system shall answer 400 naming the user (and 400 when users are archived without a `userType`). It shall archive each of them inside the same transaction as the rows with the same writes as Archive user (the archive date, and a new version of the RND feedback history `[System] Archived - <reason>. <note>` written by the PM); a user archived by someone else in the meantime shall stop the whole save with 409 naming the user. The Upload users screen shall list the missing users (Employee ID, name, email, bill type, SBU and non-billed date) with Keep (the default) or Archive for each, Archive all and Keep all and, while at least one is set to Archive, a reason from the Archive user list and a required note, prefilled "Not in the <user type> file uploaded on <DD/MM/YYYY>.", which the PM may change; only the users set to Archive shall be sent as `archive.userIds`. | Must |  | `user-import.service.spec.ts`, `user-archive-write.spec.ts`, `user-archive.service.spec.ts`, `user-import.controller.spec.ts`, `user-import.e2e-spec.ts`, web: `user-import-api.test.ts`, `user-import.test.ts`, `upload-users-dialog.test.tsx` |
| FR-DIR-019 | When a new user's position, attendance mode or onboarding date is empty or cannot be read, the system shall create the user with a default (position Other with the position name "Not set", attendance mode Physical, onboarding date the day of the upload in Asia/Dhaka) and store the names of those fields in `User.autoFilledFields` (a list that may hold only `position`, `attendanceMode` and `onboardDate`, enforced by the database; an empty list for every other user, and for a user added with Add user). The user type of a new user whose cell is empty is the `userType` of the request, or a trainee. The list shall be returned with each user of All Users, with the user profile and with the current values of an update row in the preview, and not in the export. A later upload that fills one of those fields with a value shall remove that field from the list; an empty cell shall change nothing. Saving Edit user shall empty the list; activating a user shall not change it. While the list is not empty the screens shall mark the user as Incomplete: All Users with a small amber badge next to the name whose tooltip names the fields ("Position, Attendance mode and Onboarding date were filled with a default by an upload"), the profile with the same note at the top, and Edit user with an amber outline and the line "Filled by an upload default. Check it before saving." on each field of the list; with an empty list none of them shall be shown. | Must |  | `row-checker.spec.ts`, `user-import.service.spec.ts`, `user-edit.service.spec.ts`, `user-activate.service.spec.ts`, `directory.service.spec.ts`, `user-profile.service.spec.ts`, `user-import.e2e-spec.ts`, web: `incomplete.test.tsx`, `user-import.test.ts`, `upload-users-dialog.test.tsx` |

#### 3.2.3 Skill assessment (FR-ASM)

The assessment module cites SRS INIT-01 to INIT-06, AI-01 to AI-05 and EXAM-01 to EXAM-04 as a group; the code does not map them one to one, so the Old ID column is left empty here.

| ID | Requirement | Priority | Old ID | Verified by |
| --- | --- | --- | --- | --- |
| FR-ASM-001 | When a trainee submits the “About you” intake, the system shall store the answers as the source of truth for the skill analysis. | Must |  | `assessment-manage.e2e-spec.ts` |
| FR-ASM-002 | When a PM saves an intake’s configuration, the system shall queue one QUESTION\_SET AI task. | Must |  | `f2-question-set-mcp.e2e-spec.ts` |
| FR-ASM-003 | While the question set is not saved, the system shall answer the trainee’s request with PREPARING, and with READY once it is. | Must |  | `f2-question-set-mcp.e2e-spec.ts` |
| FR-ASM-004 | The system shall allow at most 5 question-set requests per minute per user and workspace on each API instance. | Should |  | `assessment-intake.e2e-spec.ts` |
| FR-ASM-005 | When a trainee starts the assessment, the system shall start a timer, save each answer as it is given and allow an answer to be cleared. | Must |  | `assessment-intake.e2e-spec.ts` |
| FR-ASM-006 | When an attempt’s time is over, the system shall submit it as TIME\_UP, through the submit endpoint or the scheduled sweep. | Must |  | `assessment-intake.e2e-spec.ts`, `scheduled-jobs.e2e-spec.ts` |
| FR-ASM-007 | The system shall record the proctoring events away, question copy, answer paste and tab hidden, accept at most 900 events per user per minute, and show the PM an integrity level of CLEAR, REVIEW or HIGH. | Should |  | `assessment-integrity.spec.ts`, `assessment-intake.e2e-spec.ts` |
| FR-ASM-008 | When an attempt is submitted with no written answer, the system shall grade it at once; otherwise it shall queue one ASSESSMENT\_GRADING task, in the submit transaction. | Must |  | `expertise-grading.handler.spec.ts`, `f3-f5-results-mcp.e2e-spec.ts` |
| FR-ASM-009 | The system shall compute the skill analysis by a server rule, without AI, and mark a STRONG skill at 90% or more as “apply”. | Must |  | `expertise-skill-rule.spec.ts` |
| FR-ASM-010 | When weak skills exist, the system shall queue one COURSE\_SUGGESTIONS task, and when none exist the suggestions shall be final at once. | Must |  | `expertise-course-suggestions.handler.spec.ts` |
| FR-ASM-011 | The grade, skill-analysis and recommendations routes shall answer READY, PREPARING or WAITING\_FOR\_PM, and queue a task only when none is open and the latest did not fail. | Must |  | `f3-f5-results-mcp.e2e-spec.ts` |
| FR-ASM-012 | The system shall show a PM one tracker row per active trainee with the stage of the latest assessment. | Should |  | `assessment-overview.e2e-spec.ts`, `assessment-stage.spec.ts` |
| FR-ASM-013 | When a trainee asks for a retake, the system shall let a PM approve or decline it and send the trainee a “Retake decided” notice in the same transaction. | Could |  | `assessment-manage.e2e-spec.ts` |
| FR-ASM-014 | The system shall let a PM assign or dismiss each course suggestion, and assign one course to several trainees with a due date. | Should |  | `suggested-courses.e2e-spec.ts` |
| FR-ASM-015 | When a course suggestion matches an existing course of the same workspace by the matching rule, the system shall link the suggestion to that course; there is no approval step for courses. | Should |  | expertise-course-suggestions.handler.spec.ts |

#### 3.2.4 Courses, learning, course final and progress check (FR-CRS, FR-LRN, FR-FIN)

| ID | Requirement | Priority | Old ID | Verified by |
| --- | --- | --- | --- | --- |
| FR-CRS-001 | When a PM asks for a course, the system shall queue COURSE\_OUTLINE, then COURSE\_LESSON, then COURSE\_ASSESSMENT AI tasks, and assemble the course from the saved results. | Must |  | `f8-course-mcp.e2e-spec.ts` |
| FR-CRS-002 | The system shall allow at most 3 course generations per PM per hour. | Should |  | `ai-course.service.spec.ts` |
| FR-CRS-003 | The system shall refuse a lesson result outside 500 to 800 words, with more than 2 code blocks, a code block over 15 lines or more than 3 references. | Should |  | `course-lesson.spec.ts` |
| FR-CRS-004 | When a PM cancels a course generation, the system shall delete its draft. | Should |  | `course-cancel-deletes-draft.e2e-spec.ts` |
| FR-CRS-005 | If a PM assigns a course whose final question set is not written, then the system shall answer 409. | Must |  | `course-assign-needs-assessment.e2e-spec.ts` |
| FR-CRS-006 | The system shall show a trainee only the courses assigned to them, and let a PM unassign a trainee. | Must |  | `trainee-course-visibility.e2e-spec.ts` |
| FR-CRS-007 | When a PM deletes a course, the system shall first show what will be removed, then remove the course and its dependent data together. | Could |  | `course-delete.e2e-spec.ts` |
| FR-LRN-001 | The system shall show a trainee each assigned course with its modules, lessons and progress. | Must |  | `learning.e2e-spec.ts` |
| FR-LRN-002 | If a trainee opens a module before finishing the previous one, then the system shall refuse it with “Finish the previous module to unlock this one.” | Must |  | `sequential-modules.e2e-spec.ts` |
| FR-LRN-003 | The system shall report content completion and modules mastered as two different numbers. | Should | FR-LRN-03 | `learning-content-progress.e2e-spec.ts` |
| FR-LRN-004 | When a trainee’s lesson completion makes every lesson of a module complete, in any order, the system shall set the module to MASTERED and write one TOPIC\_MASTERED event in the same transaction. | Should |  | `learning.service.spec.ts`, `course-xp.e2e-spec.ts` |
| FR-LRN-005 | After that transaction commits, the system shall award the module XP (10 by default) once per trainee and module, as AWARDED within the daily cap (FR-GRW-011) and as PENDING above it; if the award fails, it shall log the failure and keep the completion. | Should |  | `course-xp.e2e-spec.ts`, `reward.service.spec.ts` |
| FR-LRN-006 | When a PM reverses a module XP event, the system shall take back the XP, keep the module MASTERED and never award that module again. | Should |  | `course-xp.e2e-spec.ts` |
| FR-LRN-007 | The system shall show a PM the roadmap of any trainee of the workspace. | Should |  | `pm-learner.service.spec.ts` |
| FR-FIN-001 | When a trainee finishes a course with no final question set, the system shall queue one COURSE\_ASSESSMENT task and show the trainee PREPARING. | Must |  | `course-final-assessment.e2e-spec.ts` |
| FR-FIN-002 | The system shall let a trainee start, answer and submit the course final, recording integrity events. | Must |  | `course-final-assessment.e2e-spec.ts` |
| FR-FIN-003 | The system shall show the trainee no mark until a PM confirms the grades. | Must |  | `final-assessment-visibility.e2e-spec.ts` |
| FR-FIN-004 | When a PM confirms a course final, the system shall save the PM’s marks; a second confirm, a confirm with no report and a confirm of a Progress Check shall each get 409. | Must |  | `course-final-review.e2e-spec.ts` |
| FR-FIN-005 | When the confirmed verdict is READY\_FOR\_INDUSTRY (70 points or more), the system shall award the course-final XP (40 by default) once as AWARDED; a lower verdict awards none, and a failed award is logged without undoing the confirm. | Must |  | `course-xp.e2e-spec.ts` |
| FR-FIN-006 | When a PM asks for a Progress Check, the system shall queue PROGRESS\_QUESTIONS, let the PM assign it weekly or monthly, and after submission queue PROGRESS\_REPORT and save the report. | Should |  | `progress-questions-mcp.e2e-spec.ts`, `progress-report-mcp.e2e-spec.ts` |
| FR-FIN-007 | The system shall let a PM close or cancel an assigned check or final. | Should |  | `ai-assessment.spec.ts` |

#### 3.2.5 Daily sprint and DS sheet (FR-SPR)

| ID | Requirement | Priority | Old ID | Verified by |
| --- | --- | --- | --- | --- |
| FR-SPR-001 | The system shall let a trainee add, edit and delete the tasks of their own sprint board, each task with a title and no category or owner. | Must |  | `sprint-manage.e2e-spec.ts` |
| FR-SPR-002 | When a trainee carries forward unfinished tasks, the system shall copy each task once, however often the request is repeated. | Must | DS-04.4 | `sprint-carry-forward.e2e-spec.ts` |
| FR-SPR-003 | The system shall always accept a sprint submission, including a day with no tasks, a weekend day or a second submission. | Must | DS-03.8 | `sprint.submit-growth.spec.ts` |
| FR-SPR-004 | When a trainee submits before the cutoff (10:00 Asia/Dhaka by default, set by a PM in the XP rules), the system shall award the on-time XP (20 by default) as AWARDED inside the submission’s transaction. | Must | DS-03.6 | `sprint.submit-growth.spec.ts`, `growth-http.e2e-spec.ts` |
| FR-SPR-005 | The system shall show a trainee a 14-day summary and the history of their sprints. | Should |  | `sprint-manage.e2e-spec.ts` |
| FR-SPR-006 | Retired in PR #69: the daily sprint meeting banner was removed, because nothing created its meetings. The attendance meeting list (FR-ATT-005) stays. | Retired | FR-DS-08, DS-08 | `sprint.removed-routes.spec.ts` |
| FR-SPR-007 | The system shall let a PM add a sprint week, with weeks starting on Monday. | Must | DS-06.2, FR-DS-04 | `pm-sheet.routes.spec.ts` |
| FR-SPR-008 | The system shall show a PM the DS sheet of a week with Yesterday, Hours, Today, Blockers and Plan per trainee per day, for the PM’s own teams only. | Must | FR-DS-06, DS-06.5 | `pm-sheet.service.spec.ts` |
| FR-SPR-009 | When a PM saves a sheet cell, the system shall check the cell’s version and refuse a stale edit. | Must | US-68, DS-06.8 | `pm-sheet.repository.spec.ts` |
| FR-SPR-010 | The system shall export a week’s DS sheet as an .xlsx file. | Must | DS-06.10 | `pm-sheet.xlsx.spec.ts` |
| FR-SPR-011 | The system shall give a PM sprint reports and each trainee’s sprint summary and board. | Should | FR-DS-07, US-69 | `pm-reports.service.spec.ts`, `pm-user-sprint.service.spec.ts` |

#### 3.2.6 Attendance and leave (FR-ATT)

| ID | Requirement | Priority | Old ID | Verified by |
| --- | --- | --- | --- | --- |
| FR-ATT-001 | The system shall let a trainee request leave and see their own requests, and let a PM approve or decline each one (PENDING, APPROVED, DECLINED); a request sends “Leave requested” to every PM of the workspace, and a decision sends “Leave decided” with the PM’s note to the trainee, each in the same transaction. The trainee page ERP shall open the part named in the address, `?tab=leave`, `?tab=erp` or `?tab=reconciliation` (the “Leave decided” notice links to `?tab=leave`), and the leave part when the address names none or another value. | Should |  | `leave-reconciliation.e2e-spec.ts`, `erp-page.test.tsx` |
| FR-ATT-002 | When leave of any type is approved, the system shall count its days as frozen for the streak; pending and declined leave freeze nothing. | Should | FR-GRW-35 | `prisma-calendar-source.e2e-spec.ts` |
| FR-ATT-003 | The system shall let a trainee ask for an attendance correction and let a PM resolve it. | Should |  | `leave-reconciliation.e2e-spec.ts` |
| FR-ATT-004 | The system shall let a PM record attendance by hand, marked as PM-entered. | Should |  | `manual-attendance.e2e-spec.ts` |
| FR-ATT-005 | The system shall derive meetings from the Blockers column of the DS sheet, because there is no Teams API. | Could |  | `meetings.e2e-spec.ts` |
| FR-ATT-006 | The system shall treat Friday and Saturday as the weekend and Sunday as a working day. | Must | FR-ATT-08 | `day-status.spec.ts`, `compute-streak.spec.ts` |
| FR-ATT-007 | The system shall answer the ERP attendance route through the ERP client; while the client is the stub, it shall report that the ERP API is not connected. | Won’t (this release) |  | `attendance.e2e-spec.ts` |

#### 3.2.7 Growth and engagement (FR-GRW, FR-ENG)

Default XP rules, which a PM may change: on-time sprint 20, module 10, course final 40, kudos 5, sprint cutoff 10:00, kudos send limit 3 a week, kudos received cap 15 a week, kudos cooldown 7 days, daily module XP cap 30, streak milestone 25 XP every 5 days, PM review multiplier 1, engagement drop alert at 30%.

| ID | Requirement | Priority | Old ID | Verified by |
| --- | --- | --- | --- | --- |
| FR-GRW-001 | The system shall let a PM read and change the XP rules and the level thresholds of the workspace. | Should |  | `xp-rules.e2e-spec.ts`, `levels.e2e-spec.ts` |
| FR-GRW-002 | The system shall record on-time sprint, course-final and streak-milestone XP, and module XP within the daily cap, as AWARDED at once, and kudos XP and module XP above the cap as PENDING until a PM decides. | Must | FR-GAM-01 (amended) | `course-xp.e2e-spec.ts`, `kudos.e2e-spec.ts` |
| FR-GRW-003 | The system shall let a PM Award, Hold, Reject or Reverse an XP event only with a non-empty reason, and tell the trainee with an “XP decisions” notice. | Should | FR-GAM-02, FR-GRW-15 | `xp-review.e2e-spec.ts` |
| FR-GRW-004 | The system shall let a PM add a manual XP adjustment with a reason. | Could |  | `xp-adjustment.e2e-spec.ts` |
| FR-GRW-005 | The system shall count only AWARDED XP toward level and rank, show a trainee only their own XP events, and send a level-up notice when a threshold is crossed. | Should | FR-GRW-23 | `xp-ledger.e2e-spec.ts`, `levels.e2e-spec.ts` |
| FR-GRW-006 | The system shall compute a streak as consecutive working days with an on-time sprint, skipping weekends and frozen days. | Should |  | `compute-streak.spec.ts`, `streak.e2e-spec.ts` |
| FR-GRW-007 | When a PM freezes a day for leave or a holiday, the system shall keep the reason private to PMs and re-check the trainee’s automatic badges. | Could | FR-GRW-59 | `growth-http.e2e-spec.ts` |
| FR-GRW-008 | The system shall support behavioural badges (with a rule, awarded and revoked automatically) and special badges (awarded by a PM with a reason), give no XP for badges, and let a PM retire a badge. | Could | FR-GAM-06, FR-GRW-50, US-91 | `badges.e2e-spec.ts` |
| FR-GRW-009 | When approved kudos behind an automatic badge are reversed or rejected, the system shall revoke that badge, and it may be earned again. | Could | US-91 | `badges.e2e-spec.ts` |
| FR-GRW-010 | The system shall show a trainee the badge catalogue with their awards and progress, and a PM each badge’s holders, paged. | Could | FR-GRW-41, FR-GRW-53 | `badges-query.e2e-spec.ts` |
| FR-ENG-001 | The system shall allow kudos only between users of the same type, in the categories HELPFUL, GREAT\_EXPLANATION and TEAMWORK. | Could | FR-ENG-54 | `kudos.e2e-spec.ts` |
| FR-ENG-002 | If a sender passes the weekly send limit, or a receiver passes the weekly received cap, then the system shall refuse the kudos or cut its XP, without telling the sender about the receiver’s XP. | Could | FR-ENG-09, FR-ENG-13 | `kudos.e2e-spec.ts` |
| FR-ENG-003 | The system shall flag suspicious kudos to PMs. | Could |  | `kudos-notices.e2e-spec.ts` |
| FR-ENG-004 | The system shall rank AWARDED XP weekly, monthly and over all time within the viewer’s PM group, and hide a trainee who opts out. | Could | FR-GAM-08 | `leaderboard.e2e-spec.ts` |
| FR-ENG-005 | The system shall let a PM create quests, record and verify a trainee’s progress, and let a trainee see their own progress. | Could | FR-ENG-27, FR-ENG-53 | `quests.e2e-spec.ts` |
| FR-GRW-011 | When a module XP event would take a learner’s AWARDED module XP of that Asia/Dhaka day above the daily cap (30 by default), the system shall record the whole event as PENDING with an over-the-cap reason, never splitting it, and keep the module MASTERED. | Should | XP-06 | reward.service.spec.ts |
| FR-GRW-012 | Each time a learner’s current streak reaches a multiple of the milestone days (5 by default), the system shall award the milestone XP (25 by default) as AWARDED once per streak and length, also for milestones reached in the 7 days before a recompute, and a broken streak shall start again from 0. | Should | XP-06 | reward.service.spec.ts, streak.e2e-spec.ts |
| FR-GRW-013 | When a PM Awards a PENDING or HELD event, the system shall award the base amount times the review multiplier (1 by default, at most 99.99), rounded half up and at least 1, and record base, multiplier and result; XP awarded at once is never multiplied. | Should | XP-06 | review-multiplier.spec.ts, xp-review.service.spec.ts |
| FR-GRW-014 | Every Monday at 00:10 Asia/Dhaka, when a trainee’s AWARDED XP of the last full week fell by at least the alert setting (30% by default) against a week before that was above 0, the system shall send every PM of the workspace one “Engagement drop” notice for that trainee and week. | Could | XP-06 | engagement-drop-alert.service.spec.ts |

#### 3.2.8 Notifications, policy, reports and dashboards (FR-NOT, FR-POL, FR-RPT, FR-DSH)

| ID | Requirement | Priority | Old ID | Verified by |
| --- | --- | --- | --- | --- |
| FR-NOT-001 | The system shall show each user their notices with an unread count, and mark one or all as read. | Should |  | `notifications-bell.e2e-spec.ts` |
| FR-NOT-002 | When a user marks all as read, the system shall leave unread a retake request that still waits for a decision. | Should | FR-NOT-02 | `notifications.controller.spec.ts` |
| FR-NOT-003 | The system shall let a PM switch notice groups off, and hide the notices of those groups from that PM. | Could |  | `notifications-preferences.e2e-spec.ts` |
| FR-POL-001 | The system shall let a PM upload the training policy as a PDF draft, edit it, publish it and activate one version. | Should |  | `policy.e2e-spec.ts` |
| FR-POL-002 | The system shall show every user the active policy version, and let a PM list versions and download a version’s file. | Should |  | `policy.e2e-spec.ts`, `policy.http.spec.ts` |
| FR-RPT-001 | The system shall let a PM prepare a weekly, bi-weekly, monthly or full-period report for a trainee across 7 areas (skill analysis, courses, proctoring, attendance, gamification, sprint, L&D feedback). | Should | FR-RPT-01, US-79 | `reports.e2e-spec.ts` |
| FR-RPT-002 | The system shall label every report figure by the status of its source. | Should | FR-RPT-03 | `reports.aggregator.spec.ts` |
| FR-RPT-003 | When a PM saves a report, the system shall create a new draft version without publishing it. | Should | US-82, FR-RPT-04 | `reports.service.spec.ts` |
| FR-RPT-004 | When a PM publishes, the system shall publish the latest saved version without a duplicate when nothing changed, and a new version when the content changed. | Should | US-84, FR-RPT-06 | `reports.service.spec.ts` |
| FR-RPT-005 | The web app shall print a report version through the browser’s print dialog (Save as PDF); the server makes and stores no PDF. | Should | FR-RPT-05 | `reports.service.spec.ts` |
| FR-RPT-006 | The system shall show a trainee their own live report and their own published versions, newest first, read only. | Should |  | `reports.e2e-spec.ts` |
| FR-RPT-007 | When a PM publishes a report version, the system shall send the trainee a “Report published” notice whose link opens that version. | Should | RPT-04 | reports.service.spec.ts, reports.e2e-spec.ts |
| FR-DSH-001 | The system shall show a trainee a dashboard of their courses, sprint and growth. | Should |  | `dashboard.service.spec.ts` |
| FR-DSH-002 | The system shall show a PM a dashboard and summaries of up to 50 trainees at a time, including modules mastered. | Should |  | `user-summary.service.spec.ts` |

#### 3.2.9 AI tasks and MCP (FR-MCP)

| ID | Requirement | Priority | Old ID | Verified by |
| --- | --- | --- | --- | --- |
| FR-MCP-001 | When a PM creates an MCP token, the system shall show the full token once, keep only a hash and a 12-character display prefix, and list the PM’s tokens. | Must |  | `mcp-tokens.e2e-spec.ts`, `mcp-tokens.spec.ts` |
| FR-MCP-002 | When a PM revokes a token, the system shall refuse every later call made with it. | Must |  | `mcp-tokens.e2e-spec.ts` |
| FR-MCP-003 | The `/mcp` endpoint shall check the request host first (403) and the bearer token second (401), and refuse more than 120 calls per minute per token (429). | Must |  | `mcp-endpoint.e2e-spec.ts` |
| FR-MCP-004 | `list_ai_tasks` shall return at most 50 open tasks of the token owner’s workspace. | Must |  | `ai-task.service.spec.ts` |
| FR-MCP-005 | When the agent claims a task, the system shall lease it to that agent for 30 minutes, after which another claim may take it. | Must |  | `ai-task.service.spec.ts` |
| FR-MCP-006 | `get_task_context` shall return only the data the task’s kind needs. | Must |  | `mcp-endpoint.e2e-spec.ts` |
| FR-MCP-007 | When the agent saves a result, the system shall validate it against the kind’s rules; if it is invalid, then the system shall refuse it with a reason (`validation_failed`) and count an attempt. | Must |  | `ai-task.service.spec.ts` |
| FR-MCP-008 | If a task fails its third attempt, then the system shall mark it FAILED, keep at most 500 characters of the last error and send a bell notice to every PM of the workspace. | Must |  | `ai-tasks-pm.e2e-spec.ts` |
| FR-MCP-009 | The system shall show a PM a summary and a list of AI tasks, and mark a task as waiting on the agent when it had no agent activity for 10 minutes. | Must |  | `ai-tasks-pm.e2e-spec.ts`, `ai-task.service.spec.ts` |
| FR-MCP-010 | The system shall let a PM requeue a failed task and cancel an open one. | Must |  | `ai-task-pm.service.spec.ts` |
| FR-MCP-011 | The system shall hold no LLM provider key and make no LLM call from the server. | Must |  | Code review (no LLM client in the API) |

#### 3.2.10 Background jobs and privacy notice (FR-JOB, FR-PRV)

| ID | Requirement | Priority | Old ID | Verified by |
| --- | --- | --- | --- | --- |
| FR-JOB-001 | While `SCHEDULED_JOBS` is not `off`, the API shall run the assessment deadline sweep on `ASSESSMENT_SWEEP_CRON` (every 10 minutes by default) and skip a run while the previous one is still going. | Must |  | `scheduled-jobs.service.spec.ts`, `job-runner.spec.ts` |
| FR-JOB-002 | The API shall archive users whose departure date has passed, and sign them out, once a day at 00:05 Asia/Dhaka (`ARCHIVE_DEPARTED_CRON`). A user with no departure date (only a Central R&D user may have none) shall never be archived by this job. | Should | FR-AUTH-06, FR-DIR-06 | `scheduled-jobs.e2e-spec.ts`, `lifecycle.spec.ts`, `directory-central-rnd.e2e-spec.ts` |
| FR-JOB-003 | Once a day at 00:10 Asia/Dhaka (`NIGHTLY_GROWTH_CRON`), the API shall refresh every active user’s streak, pay due streak milestones and re-check automatic badges, and on Mondays also run the engagement drop alert (FR-GRW-014). | Should | FR-GRW-39, FR-GRW-45 | `scheduled-jobs.service.spec.ts`, `growth-triggers.e2e-spec.ts` |
| FR-JOB-004 | Each job shall log its start, its counts and any error (never personal data), and one failed run shall not stop the next. | Must |  | `job-runner.spec.ts` |
| FR-JOB-005 | If a job’s cron setting is not a valid cron expression, then the API shall log a warning and use that job’s default. | Should |  | `scheduled-jobs.service.spec.ts` |
| FR-JOB-006 | Once a day at 00:20 Asia/Dhaka (RATE\_LIMIT\_CLEANUP\_CRON), the API shall delete the sign-in rate-limit counters whose window is over and log how many it deleted. | Should |  | scheduled-jobs.service.spec.ts, auth-rate-limit-db.e2e-spec.ts |
| FR-PRV-001 | The web app shall serve a public `/privacy` page without sign-in, linked from the sign-in page, that says what personal data is kept, who sees it, how long it is kept, and that it is a draft pending Brain Station 23 review. | Should |  | `privacy.test.tsx` |

### 3.3 Usability requirements

Targets marked “proposed” need the Owner’s approval; the measured value today is given beside each.

| ID | Requirement | Priority | Verified by |
| --- | --- | --- | --- |
| NFR-USE-001 | The main trainee and PM pages shall score at least 95 for accessibility in Lighthouse mobile mode (proposed; 100 on 8 pages after PR #67). | Should | Lighthouse run per release |
| NFR-USE-002 | No page shall scroll sideways at 375 px width. | Should | Lighthouse and manual check |
| NFR-USE-003 | While the API is waking from sleep, the web app shall show a “waking up” message instead of an error. | Should | `server-starting.test.tsx` |
| NFR-USE-004 | While an AI task is open, the screen that waits for it shall show a preparing state, and a waiting-for-PM state once the task failed or was cancelled. | Must | `task-state.test.ts` |

### 3.4 Performance requirements

| ID | Requirement | Priority | Verified by |
| --- | --- | --- | --- |
| NFR-PERF-001 | Trainee and PM read endpoints shall answer with p95 ≤ 300 ms at 20 concurrent users (proposed; all thresholds passed at 20 users in the local k6 run of 7 December 2026). | Should | `load-tests/k6/load.js` |
| NFR-PERF-002 | Trainee and PM read endpoints shall keep p99 under 500 ms up to 100 concurrent users on the reference laptop (measured 7 December 2026; 250 users was the first failing step). | Could | `load-tests/k6/stress.js` |
| NFR-PERF-003 | Building one trainee’s roadmap shall use at most 8 database queries. | Should | `latency.e2e-spec.ts` |
| NFR-PERF-004 | An expired assessment shall be submitted within 10 minutes of its deadline. | Should | `scheduled-jobs.e2e-spec.ts` |

### 3.5 Logical database requirements

- PostgreSQL through Prisma 7; the schema has 72 models and 45 enums, split into one section per module in `apps/api/prisma/schema/`.
- Every query on workspace data shall be scoped to the caller’s workspace.
- A module shall write only its own tables; it reads others’ tables or calls their exported services. A module may also call a plain function that another module exports and that takes a transaction client, so a write can share the caller’s transaction; the owner module keeps the code and its tests (ADR-0018).
- Rows that belong to a PM or a user shall carry exactly one of `pmId` or `userId`, enforced by CHECK constraints.
- No foreign key shall cascade a delete (`ON DELETE CASCADE` is refused by the migration guard), and no implicit many-to-many table is allowed.
- Every schema change shall be one new migration per PR; applied migrations are never edited.
- Data retention: archived users stay in the database; no automatic deletion of personal data exists in this release.

### 3.6 Design constraints

- A pnpm and Turborepo monorepo: `apps/api` (NestJS 12), `apps/web` (Next.js 16), `packages/contracts` (shared types).
- Business rules live in the API, never in the web app.
- Identity comes only from the signed-in session (`req.user`), never from request headers or bodies.
- One API instance: the MCP endpoint and AI question rate limits are kept in memory (the sign-in limits are in the database since PR #70) and background jobs run in the API process.
- Hosting on free tiers: Render, Vercel and Neon.
- The hosted pilot holds real staff data (since December 2026); demo data is only the local seed (`pnpm db:seed`). No key or value is copied from the main project.

### 3.7 Standards compliance

- This SRS follows ISO/IEC/IEEE 29148:2018.
- Accessibility target WCAG 2.2 AA (proposed).
- The `/mcp` endpoint follows the Model Context Protocol (Streamable HTTP, stateless).
- Production dependencies shall use only allowed licenses: MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD, BlueOak-1.0.0, CC0-1.0, CC-BY-4.0, Unlicense, Python-2.0, MPL-2.0 or Zlib (checked by `scripts/check-licenses.mjs` in CI).
- PR titles follow the conventional commit form `type(scope): text`, checked in CI.

### 3.8 Software system attributes

| ID | Attribute | Requirement | Verified by |
| --- | --- | --- | --- |
| NFR-SEC-001 | Security | The API shall send helmet headers with a content security policy of `default-src 'none'` and `frame-ancestors 'none'`. | `configure-app.spec.ts` |
| NFR-SEC-002 | Security | CI shall fail on a committed secret (gitleaks) and on a high or critical dependency advisory (`pnpm audit`). | CI jobs “Secret scan” and “Dependency audit” |
| NFR-SEC-003 | Security | Logs shall carry account ids, never passwords, tokens or email bodies. | Code review |
| NFR-OBS-001 | Observability | When `SENTRY_DSN` is set, the API shall send an error report to Sentry only for an unexpected error (a 5xx or an error that is not an HTTP error; never a 4xx), and the report shall hold no request body, cookies, headers, query string, user, breadcrumbs or real address (the route pattern, for example `/directory/users/:userId`, is sent instead) and only the first line of the error message with email addresses, user IDs and tokens masked. When `SENTRY_DSN` is not set, nothing shall be sent. | `error-reporting.spec.ts`, `error-reporting.privacy.spec.ts`, `module-filters.spec.ts` |
| NFR-REL-001 | Reliability | `/health/ready` shall answer 503 when the database is unreachable. | `health.controller.spec.ts` |
| NFR-REL-002 | Reliability | Before a migration reaches production, a Neon snapshot or restore point shall exist. | Release checklist |
| NFR-AVL-001 | Availability | The API shall be kept awake by an external ping of `/health/live`; a sleeping instance shall wake on the next request. | cron-job.org history |
| NFR-MNT-001 | Maintainability | CI shall pass lint (0 errors), typecheck, unit and e2e tests, build, the migration guard, knip in normal and production mode, the license check and the PR title check before a merge. | Required checks on `develop` |
| NFR-POR-001 | Portability | A developer shall set up the whole stack locally with one command (`pnpm setup:local`) and Docker. | `docs/setup.md` |

### 3.9 Supporting information

- 17 flow diagrams (one per module and the overall journey) in `docs/user-story-flows.md`.
- The delivery pack: handover, runbook, production smoke checklist and demo script.
- The production readiness checklist: the status of 62 common problems.

## 4. Verification

Every requirement is verified by the automated test named in its row, run in CI on every PR (unit tests and the API e2e suite on a real PostgreSQL), or by the method named there (load test, Lighthouse, code review, release checklist). A requirement counts as met only when its test passes on the release commit.

### 4.1 Traceability matrix

Each row names story IDs of [docs/user-story-flows.md](user-story-flows.md) and the requirements that cover them.

| Stories | Requirements |
| --- | --- |
| AUTH-01 sign in, AUTH-04 who am I | FR-AUTH-001, FR-AUTH-002, FR-AUTH-012 |
| AUTH-02 session renewed | FR-AUTH-003 |
| AUTH-03 sign out | FR-AUTH-011 |
| AUTH-05 reset link, AUTH-06 new password | FR-AUTH-007, FR-AUTH-008, FR-AUTH-011 |
| AUTH-07 change password | FR-AUTH-005, FR-AUTH-011 |
| AUTH-08 temporary password first | FR-AUTH-006 |
| AUTH-09, AUTH-10 create PM and trainee accounts | FR-AUTH-009, FR-DIR-003, FR-DIR-010 |
| AUTH-11 PM resets a password | FR-AUTH-010 |
| AUTH-12 first PM from the command line | none (operator tool) |
| AUTH-13 rate limits | FR-AUTH-004, FR-AUTH-008, FR-JOB-006 |
| AUTH-14 archived users and ended sessions refused | FR-AUTH-012, FR-DIR-005 |
| AUTH-15 account notices | FR-NOT-001 |
| AUTH-16 privacy notice | FR-PRV-001 |
| DIR-01, DIR-02 user list and profile | FR-DIR-001, FR-LRN-007, FR-DIR-019 (web test: `incomplete.test.tsx`) |
| DIR-03 edit a user | FR-DIR-003, FR-DIR-010, FR-DIR-019 (web tests: `incomplete.test.tsx`, `central-rnd-view.test.tsx`) |
| DIR-04 to DIR-06 archive and activate | FR-DIR-005, FR-JOB-002 |
| DIR-07 teams | FR-DIR-004 |
| DIR-08 feedback | FR-DIR-007 |
| DIR-09 search | FR-DIR-002 |
| DIR-10 export | FR-DIR-008, FR-DIR-014 |
| DIR-11 skills list | none (lookup for filters) |
| DIR-12, DIR-13 own profile | FR-DIR-006, FR-DIR-013 |
| DIR-14 peers | FR-DIR-009 |
| DIR-15 Central R&D view of All Users | FR-DIR-010, FR-DIR-011 |
| DIR-16 change billing | FR-DIR-012 |
| DIR-17 a Central R&D user reads their own details | FR-DIR-013, FR-DIR-010 |
| DIR-18 upload a file of users for one user type and see every problem, warning and default | FR-DIR-015, FR-DIR-016, FR-DIR-019 (web tests: `user-import-api.test.ts`, `user-import.test.ts`, `upload-users-dialog.test.tsx`, `users-page-upload.test.tsx`) |
| DIR-19 save the rows | FR-DIR-016, FR-DIR-017, FR-DIR-019, FR-AUTH-009 (web tests: `user-import-api.test.ts`, `user-import.test.ts`, `upload-users-dialog.test.tsx`, `api-client.test.ts`, `dialog.test.tsx`) |
| DIR-20 see who is missing from this month's file and keep or archive each | FR-DIR-018, FR-DIR-015, FR-DIR-017 (web tests: `user-import-api.test.ts`, `user-import.test.ts`, `upload-users-dialog.test.tsx`) |
| SKILL-01 About you intake | FR-ASM-001 |
| SKILL-02, SKILL-10, SKILL-17 tracker, integrity and PM reading | FR-ASM-007, FR-ASM-011, FR-ASM-012 |
| SKILL-03, SKILL-04 configuration and question task | FR-ASM-002 |
| SKILL-05 question set ready | FR-ASM-003, FR-ASM-004 |
| SKILL-06 agent writes questions | FR-ASM-002, FR-MCP-007 |
| SKILL-07, SKILL-08 timed test and saved answers | FR-ASM-005 |
| SKILL-09 proctoring | FR-ASM-007 |
| SKILL-11 to SKILL-13 submit, deadline sweep, grading | FR-ASM-006, FR-ASM-008, FR-ASM-011, FR-JOB-001 |
| SKILL-14, SKILL-16 skill analysis and result | FR-ASM-009, FR-ASM-011 |
| SKILL-15, SKILL-18 course suggestions | FR-ASM-010, FR-ASM-014, FR-ASM-015 |
| SKILL-19, SKILL-20 retake | FR-ASM-013 |
| SKILL-21 assessment notices | FR-NOT-001, FR-NOT-002 |
| CRS-01, CRS-09 course list and reading | FR-CRS-006 |
| CRS-02 to CRS-04 AI course generation | FR-CRS-001, FR-CRS-002, FR-CRS-003, FR-MCP-007 |
| CRS-05 drafts | FR-CRS-001, FR-CRS-004 |
| CRS-06, CRS-07 assign and unassign | FR-CRS-005, FR-CRS-006 |
| CRS-08 delete a course | FR-CRS-007 |
| CRS-10 course final state | FR-FIN-001 |
| LRN-01 to LRN-04 roadmap and lessons | FR-LRN-001, FR-CRS-006 |
| LRN-05 complete a lesson | FR-LRN-004 |
| LRN-06 modules open in order | FR-LRN-002 |
| LRN-07 module mastered with XP | FR-LRN-004, FR-LRN-005, FR-LRN-006, FR-GRW-011 |
| LRN-08 PM sees a roadmap | FR-LRN-003, FR-LRN-007 |
| PCK-01 to PCK-04, PCK-09, PCK-10 Progress Check | FR-FIN-006, FR-MCP-007 |
| PCK-05 course final opens | FR-FIN-001 |
| PCK-06 to PCK-08 trainee takes a check or final | FR-FIN-002, FR-FIN-003 |
| PCK-11 PM confirms a course final | FR-FIN-004, FR-FIN-005 |
| PCK-12 close or cancel | FR-FIN-007 |
| SPR-01, SPR-02 sprint board and tasks | FR-SPR-001 |
| SPR-03 carry forward | FR-SPR-002 |
| SPR-04, SPR-05 submit and on-time XP | FR-SPR-003, FR-SPR-004 |
| SPR-06 summary and history | FR-SPR-005 |
| SPR-08 to SPR-10 DS sheet and export | FR-SPR-007 to FR-SPR-010 |
| SPR-11, SPR-12 sprint reports | FR-SPR-011 |
| ATT-01, ATT-02, ATT-12 attendance from the ERP | FR-ATT-007 |
| ATT-01 the tab that the trainee page ERP opens | FR-ATT-001 |
| ATT-03 day status rule | FR-ATT-006 |
| ATT-04 attendance by hand | FR-ATT-004 |
| ATT-05 to ATT-08 leave | FR-ATT-001, FR-ATT-002 |
| ATT-09, ATT-10 corrections | FR-ATT-003 |
| ATT-11 meetings from the Blockers column | FR-ATT-005 |
| XP-01, XP-03 XP, level and growth | FR-GRW-005 |
| XP-02, XP-08, XP-09 badges | FR-GRW-008, FR-GRW-009, FR-GRW-010 |
| XP-04 PM decisions with the review multiplier | FR-GRW-003, FR-GRW-013 |
| XP-05 manual adjustment | FR-GRW-004 |
| XP-06, XP-07 XP rules and levels | FR-GRW-001 |
| XP-10 streak freeze | FR-GRW-007 |
| XP-11 XP recorded once with its first status | FR-GRW-002 |
| XP-12 nightly streak and badge check | FR-GRW-006, FR-JOB-003 |
| XP-13 XP notices | FR-GRW-003, FR-GRW-005 |
| XP-14 Weekly Hackathon (Disabled) | none |
| XP-15 daily module cap | FR-GRW-011 |
| XP-16 streak milestone | FR-GRW-012 |
| XP-17 engagement drop alert | FR-GRW-014, FR-JOB-003 |
| ENG-01, ENG-03 kudos and feed | FR-ENG-001 |
| ENG-02 kudos limits | FR-ENG-002 |
| ENG-04 suspicious kudos | FR-ENG-003 |
| ENG-05 to ENG-07 leaderboard | FR-ENG-004 |
| ENG-08 to ENG-11 quests | FR-ENG-005 |
| RPT-01, RPT-02 report data and prepare | FR-RPT-001, FR-RPT-002 |
| RPT-03 versions | FR-RPT-003 |
| RPT-04 publish | FR-RPT-004, FR-RPT-007 |
| RPT-05 print | FR-RPT-005 |
| RPT-06, RPT-07 trainee live and published reports | FR-RPT-006 |
| POL-01 to POL-06 policy | FR-POL-001, FR-POL-002 |
| DSH-01, DSH-02 PM dashboard | FR-DSH-002 |
| DSH-03 trainee dashboard | FR-DSH-001 |
| NTF-01 to NTF-03, NTF-05 notices | FR-NOT-001, FR-NOT-002 |
| NTF-04 notice groups | FR-NOT-003 |
| NTF-06 leave and retake notices | FR-ATT-001, FR-ASM-013 |
| AIQ-01, AIQ-02 MCP tokens | FR-MCP-001 |
| AIQ-03 revoke a token | FR-MCP-002 |
| AIQ-04 list tasks | FR-MCP-003, FR-MCP-004 |
| AIQ-05 claim with a lease | FR-MCP-005 |
| AIQ-06 task context | FR-MCP-006 |
| AIQ-07 save a checked result | FR-MCP-007, FR-MCP-008 |
| AIQ-08 PM AI tasks page | FR-MCP-009, NFR-USE-004 |
| AIQ-09 retry and cancel | FR-MCP-010 |
| AIQ-10 one open task per target | FR-MCP-011 (no LLM call on the server); the one-open-task rule has no requirement of its own yet |
| SYS-01 jobs start with the API | FR-JOB-001, FR-JOB-004, FR-JOB-005 |
| SYS-02 archive departed users | FR-JOB-002 |
| SYS-03 live and ready checks | NFR-REL-001, NFR-AVL-001 |
| SYS-04 rate-limit cleanup | FR-JOB-006 |
| No single story (system rules) | FR-AUTH-013, FR-MCP-011, IF-001 to IF-009 |

## 5. Appendices

### 5.1 Assumptions and dependencies

- Each PM runs an MCP client (for example Claude) with their own token, often enough that tasks finish within one 30-minute lease.
- One API instance on Render’s free plan, kept awake by cron-job.org; the web app on Vercel; PostgreSQL on Neon’s free plan (6-hour history, one snapshot).
- Brevo sends email, Supabase stores lesson files, and Microsoft 365 must let the Brevo mails through (currently quarantined; a request to the IT admin is drafted). The pilot's own Brevo key is pending (it shares a key with production).
- The hosted pilot holds real staff data (since December 2026). Demo data is only the local seed.

### 5.2 Open issues (TBD list)

- [ ] Approve or change the proposed targets in 3.3 and 3.4 (NFR-USE-001, NFR-PERF-001) and WCAG 2.2 AA as the accessibility standard, owner: Owner
- [ ] Decide when ERP (FR-ATT-007, IF-008) and Teams attendance will be connected, owner: Owner
- [ ] Alerting on error reports, owner: the maintainers. Error tracking itself: Sentry error reports were added in 2.0 and are on when `SENTRY_DSN` is set on Render (NFR-OBS-001)
- [ ] A tested database restore, owner: the maintainers. Pending: the procedure is in `docs/operations.md` and the last restore test is "not done yet"
- [ ] Review the privacy notice (FR-PRV-001) and decide consent, owner: Owner. Review by Brain Station 23 and the consent decision: requested, pending
- [ ] Decide on a retention rule for archived users’ personal data, owner: Owner
- [ ] Decide whether XP is backfilled for modules and finals finished before 26 December 2026, owner: Owner
- [x] Choose a LICENSE for the public repository. Decided on 2026-12-31: all rights reserved by Brain Station 23 PLC, see `LICENSE`.

### 5.3 Change control

- A change to a requirement is made in this doc as a new version, with a row in the version history and the PR that implements it.
- A new requirement gets the next free ID in its module; a removed requirement keeps its ID retired, never reused.
- Code that changes behaviour updates the matching requirement and its test in the same PR.
- The Owner approves each new baseline version.

### 5.4 Sign-off

| Role | Name | Decision | Date |
| --- | --- | --- | --- |
| Owner |  |  |  |
| Author (E11, DevOps and team lead) | ISFAK | Submitted for review | 2026-12-26 |
