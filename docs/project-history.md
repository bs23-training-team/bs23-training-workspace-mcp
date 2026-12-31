# Project history

The pilot was built by an **11-member team** between 2026-11-05 (the first commit) and 2026-12-31. This page records who the team was, who owned what, and the main milestones, so the rest of the repository can talk about modules and areas instead of people. From the handover, the repository is owned by **Brain Station 23 (L&D)**.

The team named its members E01 to E11 while it built the pilot. Those codes still appear in the architecture decision records (`docs/adr/`), which are dated records and were left as they were, and in dated history lines. Everywhere else the documents and code comments use the module or area name instead.

## The team

Handles and areas come from the old `.github/CODEOWNERS` and from `docs/architecture.md` (section 3.1) and `docs/repo-structure.md` as they were before the handover.

| Code | GitHub handle | Module or role (API / web) |
|---|---|---|
| E01 | @artithy | `identity`, `notifications`, `dashboard` / `shell`, `auth`, `dashboard`, `notifications`. Also owned the shared web API client and the routes in `apps/web/src/app` |
| E02 | @sanidmahmud24-cloud | `directory` (users, teams, archive, search, feedback) / `directory` |
| E03 | @BrishtyDas22 | `assessment` (skill assessment, grading, retakes, course suggestions) / `assessment` |
| E04 | @Hridrita | `course` (courses, modules, lessons, assigning a course, AI course generation; its first name was `catalog`) / `course-roadmap` |
| E05 | @mafiulululu | `learning` (roadmap, lesson progress) / `learning` |
| E06 | @ashiqurrahmancontract-commits | `sprint` (daily tasks, team sheets) / `sprint` |
| E07 | @hasibul-shant0 | `attendance` (ERP and Teams sync, leave) / `attendance` |
| E08 | @SuraiyaZahid | `reports` (versions, PDF) / `reports` |
| E09 | @mostafiz2025 | `growth-core` (XP, levels, streaks, badges) / `gamification-core` |
| E10 | @py-cxcer | `engagement` (kudos, quests, leaderboard) / `engagement`. Also the shared UI building blocks in `apps/web/src/components/ui` |
| E11 | @isfak1537 | DevOps, architecture owner and **the only reviewer**: `infra/`, `.github/`, root configuration, `scripts/`, `docs/`, the database schema, migrations and seed, `src/health`, `src/config`, `src/prisma`, the `policy` and `ai-assessment` modules, and the MCP tables (`McpToken`, `AiTask`, `AiTaskEvent`) |

E11 became the only reviewer and the architecture and schema owner on 2026-11-16 (PR #11 of the first repository); E01 and E10 had shared that role before. From then on every pull request asked E11 for review and the author merged after approval and green checks.

## Milestones

The dates and PR numbers below are read from `git log`. There are **two PR number series**. Until 2026-12-08 the numbers are those of the first repository (`bs23-training-team/bs23-training-workspace`). On 2026-12-10 this MCP edition started as a new repository and its PR numbers began again at #1.

### First repository

| Date | PR | What |
|---|---|---|
| 2026-11-05 | | First commit (`5be14f4`) |
| 2026-11-06 | #1 to #7 | Monorepo skeleton (Next.js, NestJS, Turborepo), local Postgres with Docker Compose, Prisma, shared contracts and health checks, CI, setup guide, contributing rules, CODEOWNERS and PR template, PRD and SRS as Markdown |
| 2026-11-16 | #11 | E11 becomes the only reviewer |
| 2026-11-19 | #12 | The final v1 database schema and the first migration |
| 2026-11-20 | #15, #16, #17 | Empty skeletons for all feature modules; the migration guard and the local setup script; the PR title check and automatic labels |
| 2026-11-23 | #22, #19, #29, #30 | Authentication and account provisioning; reports; XP, levels, streaks and badges; kudos, leaderboard and quests |
| 2026-11-24 | #31, #32 | The All Users list endpoint; the prototype screens moved into feature folders |
| 2026-11-27 | #75 | Web sign-in connected to the API |
| 2026-11-30 | #98, #104, #106 | The company policy page: tables, API and page |
| 2026-12-01 | #99, #111, #114, #120, #125, #127, #132, #135 | The course API with AI generation; the skill assessment chain from intake and exam to grading, course suggestions and retake decisions |
| 2026-12-02 | #162, #166, #173 | The notification bell (API and web); the PM and trainee dashboard API |
| 2026-12-04 | #205 | The final assessment (a PM assigns it, the user takes it with a timer and proctoring) |
| 2026-12-07 | #211, #213 | v1.0.0 pilot release |
| 2026-12-08 | #218, #219, #220 | Dashboard queries made faster; query plans and latency findings recorded |

### This repository (MCP edition)

| Date | PR | What |
|---|---|---|
| 2026-12-10 | #1, #3, #4 | The MCP pilot repository prepared; MCP tokens and the AI task schema; the MCP endpoint, the AI task service and tools |
| 2026-12-11 | #6 to #13 | The AI steps (question sets, grading, course suggestions, courses, progress check, lesson quizzes) moved to the MCP task queue |
| 2026-12-12 | #14, #15 | Modules unlock in order; one final assessment per course |
| 2026-12-13 | #22, #23, #25, #26, #27 | Pre-deploy hardening; browser tokens in HttpOnly cookies behind a same-site `/api` rewrite; dead code, unused tables and the browser mock store removed |
| 2026-12-21 | #49, #50 | A PM resets a trainee's password with a temporary password; password recovery and refresh hardened |
| 2026-12-24 | #56, #62, #65 | Dependency and secret checks in CI; high and critical advisories fixed; user story flows for the whole product |
| 2026-12-26 | #67, #69 | Scheduled jobs, schema drop and new CI checks; the 11 partial user stories finished |
| 2026-12-27 | #70 | Sign-in rate-limit counters kept in the database |
| 2026-12-28 | #71 | PRD, SRS, ADRs and user story flows added to the repository |
| 2026-12-30 | #73 to #77 | Central R&D details; the user upload as an API and as a monthly sync |
| 2026-12-31 | #78 | The monthly upload screen and the Incomplete mark |
| 2026-12-31 | #79 | Flaky tests steadied, the upload hardened, API errors reported to Sentry |
| 2026-12-31 | #80, #81 | Dependency updates; env examples, Redis removed, the LICENSE file, documents updated for real data |
| 2026-12-31 | the final cleanup | Tests moved into one test folder per app, E-numbers replaced by module names, CODEOWNERS removed, test reports and this page added |

## Handover

From the handover the repository is owned by **Brain Station 23 (L&D)**. How to work in it is in [CONTRIBUTING.md](../CONTRIBUTING.md). The old `.github/CODEOWNERS` was removed; code owners are to be set again in the new organisation once its team exists.
