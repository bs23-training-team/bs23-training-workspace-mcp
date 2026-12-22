# User flows

User story flow diagrams for the whole product, written from the code (web pages, feature components, API controllers, guards, AI task kinds and database writes). Every diagram is Mermaid, so GitHub shows it as a picture.

The product has three actors:

- **PM** (project manager): uses the web app under `/pm`.
- **Trainee**: uses the web app under `/trainee`.
- **Claude agent via MCP**: the PM's own Claude, connected with a personal token to `POST /mcp`. It does the AI tasks the app queues.

## Index

| # | Story | Actor | File |
| --- | --- | --- | --- |
| 01 | Sign in, sign out, refresh, session expiry and the 30 second grace | PM, Trainee | [01-sign-in-and-session.md](01-sign-in-and-session.md) |
| 02 | Forgot password and reset by link | PM, Trainee | [02-forgot-and-reset-password.md](02-forgot-and-reset-password.md) |
| 03 | PM resets a trainee password, forced password change | PM, Trainee | [03-pm-resets-trainee-password.md](03-pm-resets-trainee-password.md) |
| 04 | PM creates accounts and teams | PM | [04-pm-creates-accounts-and-teams.md](04-pm-creates-accounts-and-teams.md) |
| 05 | PM archives and activates users, departure-date job | PM | [05-pm-archives-and-activates-users.md](05-pm-archives-and-activates-users.md) |
| 06 | Skill Assessment: About you, PM settings, question set (AI task) | Trainee, PM, Agent | [06-skill-assessment-intake-and-question-set.md](06-skill-assessment-intake-and-question-set.md) |
| 07 | Skill Assessment: taking it, batched saves, submit | Trainee | [07-skill-assessment-taking.md](07-skill-assessment-taking.md) |
| 08 | Skill Assessment: grading and course suggestions (AI tasks), results, PM tracker | Trainee, PM, Agent | [08-skill-assessment-grading-suggestions-and-tracker.md](08-skill-assessment-grading-suggestions-and-tracker.md) |
| 09 | Progress Check: questions and report (AI tasks), PM confirmation | PM, Trainee, Agent | [09-progress-check.md](09-progress-check.md) |
| 10 | Course generation: outline, lessons, final assessment, drafts, cancel, retry | PM, Agent | [10-course-generation.md](10-course-generation.md) |
| 11 | Suggested courses board: assign with due date, dismiss | PM | [11-suggested-courses-board.md](11-suggested-courses-board.md) |
| 12 | Trainee roadmap and module unlock order | Trainee | [12-trainee-learning-roadmap.md](12-trainee-learning-roadmap.md) |
| 13 | Course final assessment and PM grade confirmation | Trainee, PM, Agent | [13-course-final-assessment.md](13-course-final-assessment.md) |
| 14 | Daily sprint (trainee) and sprint sheets (PM) | Trainee, PM | [14-sprint.md](14-sprint.md) |
| 15 | Attendance, leave and reconciliation | Trainee, PM | [15-attendance-leave-and-reconciliation.md](15-attendance-leave-and-reconciliation.md) |
| 16 | Evaluation reports and dashboards | PM, Trainee | [16-reports-and-dashboards.md](16-reports-and-dashboards.md) |
| 17 | Engagement and gamification: XP, kudos, quests, badges, leaderboard | Trainee, PM | [17-engagement-and-gamification.md](17-engagement-and-gamification.md) |
| 18 | Notifications: bell and PM preferences | PM, Trainee | [18-notifications.md](18-notifications.md) |
| 19 | Policy PDF upload, draft, publish, read | PM, Trainee | [19-policy-pdf-upload.md](19-policy-pdf-upload.md) |
| 20 | MCP token create, connect and revoke | PM | [20-mcp-token-create-and-revoke.md](20-mcp-token-create-and-revoke.md) |
| 21 | Agent loop: list, claim, read context, save; lease; silent task | Agent, PM | [21-agent-loop-lease-and-silent-task.md](21-agent-loop-lease-and-silent-task.md) |
| 22 | PM AI tasks page: watch, retry, cancel | PM | [22-pm-ai-tasks-page.md](22-pm-ai-tasks-page.md) |
| 23 | Course delete and data clean-up | PM, Operator | [23-course-delete-and-data-cleanup.md](23-course-delete-and-data-cleanup.md) |
| 24 | Profiles, search, feedback, export, peers | PM, Trainee | [24-profiles-search-and-export.md](24-profiles-search-and-export.md) |

## Legend

- Solid arrows and boxes: the step was read in the code (a page or component, a controller route with its guard, a service method, a database write, or an AI task kind).
- A dashed arrow or a dashed line to a note, with the word **unverified**: the step is described in a comment or a document, or its caller or scheduler could not be found in the repo.
- `alt` and `else` blocks are error and branch cases with the HTTP status the code throws (400, 401, 403, 404, 409, 413, 415, 422, 429) or the tool error code on the MCP side.
- `->>` is a call, `-->>` is an answer. In a `flowchart`, a diamond is a decision.
- All names in the diagrams are demo names. No real emails, tokens or passwords appear.

Common guards in every API file: `JwtAuthGuard` (401 when there is no valid session), `RolesGuard` with `@Roles('PM')` or `@Roles('USER')` (403 for the other role), and a PM or trainee who must change the password can only reach the change-password route until they have changed it (`@AllowMustChangePassword`). `POST /mcp` has its own guards: `McpHostGuard` (403), `McpTokenGuard` (401 and 429).

## Overview

```mermaid
flowchart LR
    PM([PM])
    TR([Trainee])
    AG([Claude agent via MCP])

    subgraph ACC[Accounts and access]
        SI[Sign in, refresh, reset password]
        DIR[Users, teams, archive, profiles]
        SET[Settings and MCP tokens]
    end

    subgraph SKL[Skills and learning]
        SA[Skill Assessment]
        PC[Progress Check]
        CG[Course generation and delete]
        BOARD[Suggested courses board]
        RM[Roadmap and course final assessment]
    end

    subgraph DAY[Daily work and follow-up]
        SP[Sprint]
        AT[Attendance and leave]
        RP[Reports and dashboards]
        EN[XP, kudos, badges]
        NT[Notifications]
        PO[Policy]
    end

    subgraph Q[AI task queue]
        QT[AI tasks page]
        MCP[POST /mcp: list, claim, context, save]
    end

    PM --> SI
    TR --> SI
    PM --> DIR
    PM --> SET
    SET -->|create token| AG
    PM --> SA
    TR --> SA
    PM --> PC
    TR --> PC
    PM --> CG
    PM --> BOARD
    TR --> RM
    PM --> RM
    TR --> SP
    PM --> SP
    TR --> AT
    PM --> AT
    PM --> RP
    TR --> RP
    TR --> EN
    PM --> EN
    PM --> NT
    TR --> NT
    PM --> PO
    TR --> PO

    SA -->|question set, grading, suggestions| QT
    PC -->|questions, report| QT
    CG -->|outline, lessons, final assessment| QT
    RM -->|final assessment| QT
    PM --> QT
    QT --- MCP
    AG --> MCP
    MCP -->|saved result| SA
    MCP -->|saved result| PC
    MCP -->|saved result| CG
    MCP -->|saved result| RM
    BOARD --> CG
    SA --> BOARD
    QT -->|task failed| NT
```

How to read it: the PM and the trainee use the web pages on the left. Whenever a step needs written content (questions, marks, a report, a course), the app puts an AI task in the queue. The PM's Claude agent takes tasks from the queue through `/mcp` and saves the result. The app then moves on (for example, a saved question set lets the trainee start). When a task fails, every PM gets a bell notice.

## Rendering

Each file holds Mermaid blocks that GitHub renders. To check them locally:

```
pnpm dlx @mermaid-js/mermaid-cli -i docs/user-flows/01-sign-in-and-session.md -o /tmp/01.svg
```

The SVG goes to `/tmp` and is not part of the repo.
