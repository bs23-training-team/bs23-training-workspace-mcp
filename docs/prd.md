# BS23 MCP pilot: Product Requirements Document (PRD)

Dec 31, 2026 · @ISFAK

## 1. Document control

This PRD describes the MCP pilot as it runs today: `develop` at commit `44a2076` (PR #83, merged 31 December 2026), released as v2.0.0.

| Field | Value |
| --- | --- |
| Product | BS23 Training Workspace, MCP pilot (repository `bs23-training-team/bs23-training-workspace-mcp`) |
| Version | 1.4 |
| Status | In review |
| Author | ISFAK (DevOps and team lead) |
| Approvers | Owner |
| Target release | Hosted pilot running since December 2026 and holding real staff data since December 2026; the entry criteria for real data in section 12 are not all met (status there) |
| Related links | [SRS](srs.md) · [User stories and flows](user-story-flows.md) · [Architecture decisions](adr/README.md) · [Architecture](architecture.md) · [Setup](setup.md) |

| Version | Date | Author | Change |
| --- | --- | --- | --- |
| 1.0 | 2026-12-26 | ISFAK | First complete version, written from the code after PR #67 |
| 1.1 | 2026-12-26 | ISFAK | PR #68 and #69: leave, retake and report notices, four XP rules, published reports for trainees; meeting banner and dashboard exam counts removed; US-036 and US-037 added |
| 1.2 | 2026-12-28 | ISFAK | PR #70: sign-in rate-limit counters kept in the database. Moved into the repository as `docs/prd.md`; the story list US-001 to US-037 moved to `docs/user-story-flows.md`, whose story IDs the SRS now traces |
| 1.3 | 2026-12-31 | ISFAK | The hosted pilot holds real staff data (since December 2026), so every "demo data only" statement about hosted environments is replaced by that fact and by the status of each entry criterion for real data (section 12); Sentry error reports added to the API; the LICENSE decided; Redis removed from local Docker. Demo data now means only the local seed |
| 1.4 | 2026-12-31 | ISFAK | The PRD now describes `develop` at `44a2076` (PR #83), released as v2.0.0, where version 1.3 named `7fda055` (PR #70). The story count in section 7 is corrected from 168 to 174, the count of the story rows of `docs/user-story-flows.md` (172 Implemented, 2 Disabled; 17 diagrams as before). Section 6 now names two Directory features that the code has had since PR #73 to #78 and the PRD did not list: the Central R&D details of users and the monthly user upload (ADR-0017 and ADR-0018). Also since PR #70 and not listed before: the trainee page ERP opening the tab its address names (PR #79) and the final cleanup of PR #83 (tests in `apps/api/test` and `apps/web/test`, `docs/project-history.md`, `docs/test-reports`, CODEOWNERS removed). No goal, metric or risk changed |

## 2. Summary

The main BS23 Training Workspace calls a paid LLM API (OpenRouter) from the server for every AI step, such as question sets, grading and course outlines. The MCP pilot keeps the same training workflow but moves that AI work to the PM’s own AI agent: the app queues AI tasks, the agent claims and answers them through the `/mcp` endpoint, and the server checks every result before saving it. The server holds no LLM key and pays no per-call AI cost, and a PM can see and retry every AI task.

## 3. Problem statement

- **Who has the problem:** BS23 L&D project managers (PMs) who run trainee programmes, and the trainees in those programmes.
- **The problem:** in the main workspace every AI feature depends on one LLM key kept on the server. The server pays for each call, the key must be guarded and rotated, and the model is chosen by the server, not by the PM who reviews the output.
- **Evidence:** the main project’s code calls OpenRouter for each AI step, and the pilot’s code reads no LLM key at all (see the diff report). No cost or usage figures were collected for either project.
- **Why now:** the pilot tests whether MCP can carry the whole AI workload before the main workspace adopts it. The business deadline for that decision is an open question (section 14).
- **Cost of doing nothing:** the main workspace keeps its per-call AI cost and its LLM key risk. The cost itself was not measured.

## 4. Goals, non-goals and success metrics

**Goals**

- Every AI step of the training workflow runs through the PM’s own agent over MCP, with no LLM key on the server.
- Trainees and PMs finish the core flows (sign-in, skill assessment, learning roadmap, daily sprint, growth) on the hosted pilot without errors.
- No AI result reaches a trainee before the server’s rules have checked it.
- A PM can see, retry or cancel every AI task.

**Non-goals** *(things a reader might expect this pilot to do, but it will not)*

- Be a demo: the hosted pilot has held real staff data since December 2026, so the entry criteria in section 12 are owed, not optional. Their status is in section 12.
- Read attendance from the ERP or from Microsoft Teams: both integrations are not connected.
- Replace PM judgement: PMs still confirm course finals, decide kudos XP and approve leave.
- Run more than one API instance or serve large organisations.
- Ship a mobile app: the product is a responsive web app.

All targets below are **proposed by the author** and need the Owner’s approval. “Not measured” means the pilot has no baseline yet.

| Metric | Type | Baseline | Target (proposed) | Measured by | By when |
| --- | --- | --- | --- | --- | --- |
| AI tasks finished (DONE) within one 30-minute lease of being claimed | Primary | Not measured | ≥ 90% | PM AI tasks page (`/pm/ai-tasks/summary`) | End of pilot |
| AI tasks that end FAILED after 3 attempts | Secondary | Not measured | ≤ 5% | PM AI tasks page | End of pilot |
| Trainee working days with an on-time sprint (before the 10:00 cutoff) | Primary | Not measured | ≥ 80% | Sprint reports (`/pm/sprint/reports`) | End of pilot |
| Assigned skill assessments submitted before their deadline | Secondary | Not measured | ≥ 90% | Assessment overview (`/assessment/overview`) | End of pilot |
| API p95 latency on trainee and PM reads at 20 concurrent users | Guardrail (must not get worse) | All endpoint thresholds (p99 under 500 ms) passed at 20 users in the local k6 run of 7 December 2026 | p95 ≤ 300 ms | k6 load test (`load-tests/k6`) | Before each release |
| Failed `/health/ready` checks in a week | Guardrail (must not get worse) | Not measured | 0 | Render logs and cron-job.org history | Ongoing |

## 5. Users and personas

The app has two sign-in roles, `USER` (trainee) and `PM`. The AI agent acts through a PM’s MCP token, and the operator works outside the app.

| Persona | Description | Main job to be done | Current workaround |
| --- | --- | --- | --- |
| Trainee | A new hire in a training programme (role `USER`), signs in with an employee id such as BS2203 | When I start a programme, I want to know my skill gaps, learn my assigned courses and report my daily work, so I can show progress and earn XP | Not recorded (assumption: a shared daily standup sheet, which the DS sheet copies) |
| PM | An L&D project manager (role `PM`) who creates accounts, teams and courses and reviews trainees | When I run a batch, I want to assess trainees, assign courses, follow sprints and attendance and report on each person, so I can decide who is ready for industry | Not recorded (assumption: a manual DS sheet and separate tools) |
| PM’s AI agent | An MCP client such as Claude, connected with a token the PM creates | When the app has AI work queued, I want to claim one task, read its context and save a result the server accepts, so the PM gets questions, grades and courses without a server LLM key | None: this replaces the server’s LLM calls |
| Operator | The maintainer (DevOps), outside the app | When something breaks or a release goes out, I want a runbook, health checks and logs, so I can restore service quickly | The delivery pack’s runbook and smoke checklist |

## 6. Scope

- **In scope (this release):**
  - Accounts and sign-in: PM-created accounts, login, refresh, logout, password change, forgot and reset, PM reset of a trainee password.
  - Directory: trainee and PM profiles and photos, teams, search, peers, archive and activate, profile export, the Central R&D details of users, and the monthly upload of users from an .xlsx or .csv file (checked first, then saved in one step, with the missing users offered for archive).
  - Skill assessment: intake, AI question set, timed test with proctoring signals, grading, skill analysis, course suggestions, retakes.
  - Courses and learning: AI course generation, assignment, a roadmap with modules unlocked in order, lesson completion, course final assessment.
  - Daily sprint: tasks, carry forward, on-time submission, the PM DS sheet and its Excel export, sprint reports.
  - Attendance: leave requests and decisions, manual attendance, reconciliation, meetings read from the sprint blockers.
  - Growth and engagement: XP rules, levels, badges, streaks and freezes, kudos, leaderboard, quests.
  - Notifications, the training policy PDF, PM reports and dashboards.
  - MCP: PM tokens, the AI task queue, the `/mcp` endpoint and the PM AI tasks page.
  - Background jobs inside the API: assessment deadline sweep, archive of departed users, nightly streak and badge check.
  - A draft public privacy notice.
- **Out of scope:**
  - ERP attendance: the ERP client is an empty stub (v2 handover in `apps/api/src/modules/attendance/docs/erp-v2-handover.md`).
  - Microsoft Teams attendance: no Teams API; meetings come from the sprint blockers text.
  - A consent screen and a mobile app. Alerting on error reports.
- **Later / future:**
  - Connect the ERP and Teams integrations.
  - Get the privacy notice reviewed by Brain Station 23 and decide consent (requested, pending).
  - Alerts on error reports, a tested database restore (pending), the pilot's own Brevo key (pending).
  - Backfill of XP for modules and finals completed before 26 December 2026.

## 7. User stories and requirements

The user stories live in one place: [docs/user-story-flows.md](user-story-flows.md). It lists every story with its actor, entry point, API endpoints, status and code evidence, and draws one flow diagram per module (174 stories and 17 diagrams at commit `44a2076`). The [SRS](srs.md) turns those stories into testable requirements with a MoSCoW priority (section 3.2) and traces each story to its requirements (section 4.1).

The 37 summary stories US-001 to US-037 that this section held until version 1.1 are kept in the git history of this file.

## 8. User experience

- **Key flows:** one Mermaid diagram per module, plus the overall journey of a trainee, in [docs/user-story-flows.md](user-story-flows.md). The older `docs/user-flows/` folder was removed so that each flow is drawn once.
- **Designs:** the running web app is the design reference; shared UI parts live in `apps/web/src/components/ui`. No separate design file is recorded (open question).
- **States to design:** loading and “waiting for the agent” states exist on the slow AI paths; a sleeping API shows a clear “waking up” message; failed actions show an error message. Empty, no-permission and offline states were not checked screen by screen.
- **Content and language:** English only. The copy owner is an open question.
- **Accessibility:** proposed target WCAG 2.2 AA. Lighthouse (mobile mode, local build) scored 100 for accessibility on the 8 main pages after PR #67; no screen reader or keyboard-only test yet.

## 9. Non-functional expectations

Product-level expectations; the SRS states the measurable NFRs.

- **Performance:** trainee and PM pages answer quickly at pilot scale. Baseline: in the local k6 run of 7 December 2026 every endpoint threshold (p99 under 500 ms) held up to 100 concurrent users; latency, not errors, failed first at 250 users. The hosted stack was not load tested.
- **Security and privacy:** the hosted pilot has held real staff data since December 2026 (demo data is only the local seed). Identity comes only from the signed-in session (HttpOnly cookies, 15-minute access token, refresh rotation with reuse detection). Sign-in, refresh and password routes are rate limited, with the counters in the database so a restart does not clear them; there is no account lockout. No LLM key on the server; MCP tokens are per PM, shown once and revocable. A draft privacy notice exists; its review by Brain Station 23 and the decision on consent are requested and pending.
- **Reliability:** a free single Render instance that sleeps when idle; cron-job.org pings it to keep it awake. Render and Vercel can roll back a deploy; database migrations are one-way, so a Neon snapshot is taken before each migration. Sentry error reports were added to the API (on when `SENTRY_DSN` is set on Render; no personal data is sent). There is no alerting yet, and a database restore has not been tested (see [operations](operations.md)).
- **Scale:** pilot size, one PM workspace with a small trainee batch (exact numbers are an open question). One API instance, so in-memory MCP and AI request limits and in-process jobs are acceptable.
- **Platforms:** web only, current desktop and mobile browsers; no page scrolls sideways at 375 px width. No native app.

## 10. Analytics and tracking

The pilot has no analytics tool and sends no tracking events. Each metric in section 4 is read from data the app already stores, through an existing screen.

| Source (screen or log) | Data it reads | Answers which metric |
| --- | --- | --- |
| PM AI tasks page (`/pm/ai-tasks/summary`, `/pm/ai-tasks`) | `AiTask` status, attempts, claim and update times | AI tasks finished within one lease; AI tasks that fail |
| Sprint reports (`/pm/sprint/reports`) | Sprint submissions and their on-time flag | On-time sprint days |
| Assessment overview (`/assessment/overview`) | Assessment status, deadline and submit reason | Assessments submitted before the deadline |
| k6 load tests (`load-tests/k6`) | Request latency per endpoint | API p95 latency |
| Render logs and cron-job.org history | `/health/ready` answers and scheduled job log lines | Failed health checks |

Whether to add product analytics (screen views, funnels) is an open question.

## 11. Dependencies and assumptions

- **Dependencies:**
  - Hosting: Render (API, free single instance), Vercel (web, with an `/api` rewrite to the API), Neon (Postgres, free plan: 6-hour history and one snapshot).
  - Services: Brevo for email, Supabase storage for lesson files, cron-job.org to keep the API awake.
  - AI: an MCP client run by each PM (for example Claude) with that PM’s token.
  - Engineering: GitHub with Actions CI and Dependabot.
  - Corporate mail: Microsoft 365 currently quarantines the Brevo reset mails; a request to the IT admin is drafted.
- **Assumptions** (each with how it will be checked):
  - PMs will run their agent often enough that AI tasks finish within one 30-minute lease. Check: the AI tasks metric in section 4.
  - The free Render instance stays awake through cron-job.org, so scheduled jobs run on time. Check: the 00:05 and 00:10 job lines in the Render logs each day.
  - The 10-minute deadline sweep keeps Neon compute within the free plan. Check: Neon Usage one day after PR #67.
  - The pilot works well enough on real staff data. Check: a pilot review with the Owner.
- **Constraints:** free hosting tiers and one API instance; real staff data in the hosted pilot, so every migration follows ADR-0007; one migration per PR, taken with a Neon snapshot first; the team’s module owners (see [project history](project-history.md)) own their modules; merges only after green CI with required checks.

## 12. Release plan

| Phase | Audience | Entry criteria | Exit criteria | Date |
| --- | --- | --- | --- | --- |
| Internal build | The 11-member team, local machines | Main project copied into the pilot repository | Core flows work locally, CI green | Done, before December 2026 |
| Hosted pilot (now) | Chosen PMs and trainees; real staff data since December 2026 | Deploy on Render, Vercel and Neon; smoke checklist passed | Section 4 metrics measured over the pilot; no open P0 or P1 bug | Running since December 2026; end date open |
| Real-data use | A real trainee batch | The entry criteria listed below: privacy notice reviewed by Brain Station 23 and consent decided; the pilot's own Brevo key; error tracking; a database restore tested; reset and account mails reach Microsoft 365 inboxes | Owner sign-off after one batch | Real staff data has been in the hosted pilot since December 2026, before all criteria were met; status below |
| Adoption in the main workspace | All BS23 L&D programmes | Real-data phase exit met; decision on MCP versus the server LLM | Main workspace runs AI work over MCP | Open |

**Status of the entry criteria for real data (as of 2026-12-31).** Real staff data has been in the hosted pilot since December 2026. Pending items are not done.

| Entry criterion | Status |
| --- | --- |
| Privacy notice reviewed by Brain Station 23 and consent decided | Requested, pending. The draft notice is at `/privacy`. |
| The pilot's own Brevo key | Pending. The pilot still shares a key with production. |
| Error tracking | Sentry error reports added to the API (on when `SENTRY_DSN` is set on Render). Alerting is not set up. |
| A tested database restore | Pending. The procedure is in [operations](operations.md); the last restore test is "not done yet". |
| Reset and account mails reach Microsoft 365 inboxes | Pending. Microsoft 365 still quarantines the Brevo mails; a request to the IT admin is drafted. |

- **Rollout control:** `SCHEDULED_JOBS=off` on Render stops the three background jobs; Render and Vercel can roll back a deploy; a Neon snapshot (`before-pr-67`, kept without expiry) and the 6-hour history cover the database, because migrations are one-way.
- **Launch checklist:** the delivery pack’s runbook, smoke checklist and demo script; required CI checks green; the production readiness checklist reviewed.

## 13. Risks and mitigations

Likelihood and impact are the author’s estimates.

| Risk | Likelihood | Impact | Mitigation | Owner |
| --- | --- | --- | --- | --- |
| PMs do not run their agent, so AI tasks wait and trainees are blocked | Medium | High | AI tasks page flags tasks with no agent activity for 10 minutes; tasks can be requeued; bell notice to PMs after 3 failed attempts | PM |
| The free Render instance sleeps or restarts, so scheduled jobs are missed | Medium | Medium | cron-job.org pings the API; the sweep and nightly jobs catch up on their next run | Maintainers |
| Reset emails go to quarantine in Microsoft 365 | High | High | Request to the IT admin to allow the sender or fix the sender domain | Maintainers |
| A one-way migration damages data | Low | High | Neon snapshot before each migration, pre-merge check SQL, one migration per PR | Maintainers |
| Real staff data is in the hosted pilot while the privacy review and the consent decision are pending | Happened (December 2026) | High | The draft privacy notice is public; its review by Brain Station 23 and the consent decision are requested and pending; entry criteria and their status in section 12; Sentry sends no personal data | Owner |
| Errors in production go unnoticed | Medium | Medium | Health checks, Render logs and Sentry error reports (on when `SENTRY_DSN` is set on Render); no alerting yet | Maintainers |
| The production Brevo key is shared with the pilot | Medium | Medium | The pilot's own Brevo key is pending; until then rotate the shared key on both APIs | Maintainers |
| The hosted database cannot be restored, because no restore was ever tested | Medium | High | A Neon snapshot before each migration; the restore procedure in [operations](operations.md); the last restore test is "not done yet" | Maintainers |
| An AI result is wrong or unfair | Medium | Medium | Server rules check every result; PMs confirm course finals and can Reverse XP | PM |

## 14. Open questions

Owners are proposed; “needed by” dates are for the Owner to set.

- [ ] Approve or change the proposed targets in section 4 and the MoSCoW priorities in section 7, owner: Owner, needed by: before the pilot review
- [ ] When does the pilot end, and what date is the MCP adoption decision due? owner: Owner
- [ ] How many PMs and trainees take part in the pilot? owner: Owner
- [ ] Is there a design file or brand guide the web app must follow? owner: Owner
- [ ] Who owns the product copy, and is Bangla needed? owner: Owner
- [ ] Should the product add analytics (screen views, funnels)? owner: Owner
- [ ] Should XP be backfilled for modules and finals finished before 26 December 2026? owner: Owner
- [x] Which LICENSE should the public repository use? Decided on 2026-12-31: all rights reserved by Brain Station 23 PLC, see `LICENSE`.
- [ ] Who reviews the privacy notice at Brain Station 23? owner: Owner
- [ ] When will the ERP and Teams integrations be connected, if at all? owner: Owner

## 15. Sign-off

| Role | Name | Decision | Date |
| --- | --- | --- | --- |
| Owner |  |  |  |
| Author (E11, DevOps and team lead) | ISFAK | Submitted for review | 2026-12-26 |
