# API module: `growth-core`

**Requirements:** gamification SRS (Growth) · PRD US-86 to US-91

XP ledger and rules, PM review and manual adjustment, levels, sprint streak with private freezes, and
badges. The only module that writes XP. Other modules ask it through its exported services.

## What it does

| Area | Rules |
| --- | --- |
| **XP ledger** | Append-only `XpEvent`, unique per `(workspace, key)` so reporting a fact twice pays once. Only `AWARDED` XP counts. Quest, manual, on-time sprint, completed module, passed course final and streak milestone XP start `AWARDED`; only kudos XP starts `PENDING` and waits for a PM. Module XP over the daily cap (below) also starts `PENDING`. |
| **Reward core** | Other modules report a FACT (a sprint, a completed module, a passed course final); this module decides the day, the amount and the key. All three are `AWARDED` at once, each with a level-up notice, and a PM can still reverse them with a reason. The key is unique per fact (`sprint:<user>:<day>`, `module:<user>:<module>`, `final:<user>:<final assessment>`), so a fact reported twice pays once, even after a PM reversed it. Learning reports a module when the learner completes its last lesson; a PM's confirm of a `READY_FOR_INDUSTRY` course final (70 points or more) reports the final. |
| **Module XP daily cap** | `verifiedModuleDailyCap` (default 30): when the AWARDED module XP of a learner for one day plus a new module's XP would pass the cap, the whole event is saved `PENDING` with the reason in its evidence and a PM decides it in the review queue. The module stays `MASTERED`. An event is never split. A cap of 0 sends every module's XP to review. |
| **PM review** | A PM awards, holds, rejects or reverses an event, always with a reason, for any user of the workspace. One transaction, per-user lock, never below 0 XP, one `XpReview` row per decision, notice to the user. |
| **PM review multiplier** | `pmReviewMultiplier` (default 1, at most 99.99): when a PM awards an event that waited as `PENDING` or `HELD` (kudos, module XP over the cap), the XP becomes base × multiplier, rounded half up and never below 1 (`xp/review-multiplier.ts`). The event, the review row and the notice show the base, the multiplier and the result (for example "base 5 XP × 1.5 = 8 XP") when the multiplier is not 1; the review queue toast says it too. XP that is `AWARDED` at once (sprint, module, final, quest, streak milestone, manual adjustment) is never multiplied. |
| **Manual adjustment** | A PM changes a user's XP by a non-zero whole number with a reason. `AWARDED` at once, no review row, never takes the total below 0, even when several arrive together. |
| **Levels and XP rules** | A level set is saved as one set (retire changed levels first, then insert). A "Level up" notice is created only when EARNED XP crosses a threshold. All five XP rules the PM sees (module cap, streak milestone XP and days, review multiplier, engagement drop percent) are enforced, and each field has a help text on the PM XP rules page. |
| **Streak and freezes** | Consecutive working days with an **on-time** sprint (a late one is a missed day); Friday and Saturday, leave, holidays and PM freezes neither count nor break it. The `Streak` row is a cache recomputed on demand (`GrowthTriggersService.nightly` is the nightly entry point, with `runStreakRefresh` as its first part; the API scheduler runs it every night at 00:10 Asia/Dhaka, see `apps/api/README.md`, "Background jobs"). |
| **Streak milestone XP** | `streakMilestone` XP (default 25) at every `streakMilestoneDays` (default 5) days of the current streak: 5, 10, 15 and so on. It runs inside `StreakService.recalc`, so it runs wherever the streak is recomputed (a sprint submit, a kudos decision, a freeze, the nightly run), in the same transaction, `AWARDED` at once with a level-up notice. The key is `streak:<user>:<first day of the run>:<length>`, so a milestone pays once; a broken streak starts a new run with a new first day, and its milestones pay again. A milestone reached more than 7 days before the day of the recompute is skipped, so a deploy does not pay old streaks retroactively (the first nightly run after a deploy may still pay a milestone from the last 7 days). An amount of 0 pays nothing. |
| **Engagement drop alert** | `engagementDropAlertPct` (default 30): every Monday, in the 00:10 nightly job (`alerts/engagement-drop-alert.service.ts`, called from `GrowthTriggersService.nightly`), the AWARDED XP of the last full week (Monday to Sunday) is compared with the week before. When the week before had XP and the drop is at least the percent, every PM of the workspace gets one notice "Engagement drop" (own group on the PM notice settings) per trainee per week. The message names the trainee and both totals; the link opens that trainee on the PM Gamification page. A repeated run the same Monday finds the first notice and sends nothing. Archived users are not checked. |
| **Badges** | Special (a PM awards, with evidence) and Behavioral (awarded automatically by a rule: sprint streak, on-time streak, kudos from different people). One row per badge and user; revoke needs a reason; a badge a PM revoked is never awarded to that user again, by hand or automatically. Badges give no XP. |

## Layout

```
growth-core/
├── growth-core.module.ts        # providers, controllers; already registered in src/app.module.ts
├── index.ts                     # PUBLIC surface: other modules import from here only
├── xp.controller.ts             # HTTP only
├── settings.controller.ts
├── streak-badges.controller.ts
├── http/                        # ActorGuard, @CurrentActor, error filter, request readers
├── xp/                          # ledger, reward, review, adjustment, rules, query services
├── levels/  streak/  badges/    # one service each, with the pure rules in their own file
├── alerts/                      # the Monday engagement drop alert and its pure rule
├── time/                        # org time (Asia/Dhaka, Monday weeks): the one place for day maths
├── ports/                       # interfaces to other modules (sprint, calendar, kudos, notifications)
└── testing/                     # fakes and the test-only login, used only by tests
```

## Routes

| Route | Who |
| --- | --- |
| `POST /pm/xp-events/:id/decision`, `POST /pm/xp-adjustments` | PM |
| `GET /pm/xp-events?status=&userId=&cursor=&limit=` (review queue over every active user; `status` is one status or several joined by commas, e.g. `PENDING,HELD`; each event carries the user's name and `managedByYou`, always true; the queue also lists archived users) | PM |
| `GET /pm/xp-rules`, `PUT /pm/xp-rules` | PM |
| `GET /levels` (any), `PUT /pm/levels` | any / PM |
| `POST /pm/streak-freezes` (any user of the workspace; the freeze is stored with its private reason and the streak counts it at once. No route lists freezes) | PM |
| `POST /pm/badges` (`kind` optional: a rule means Behavioral, no rule means Special), `POST /pm/badges/:id/retire`, `POST /pm/badges/:id/awards`, `POST /pm/badge-awards/:id/revoke` | PM |
| `GET /badges?cursor=&limit=` (a user: own award and progress; a PM: every badge with who holds it, each award marked `managedByYou` (always true); an automatic award shows no awarding PM. Evidence: a user gets it for their own awards; a PM for every award. A PM's badge carries the first 20 holders and `awardsNextCursor`) | any |
| `GET /pm/badges/:id/awards?cursor=&limit=` (the next holders of one badge) | PM |
| `GET /pm/growth-summary?cursor=` (one line per user: XP, level, streak, `managedByYou`, always true; the users come from `visibility/pm-visible-users.ts`, the directory's rule) | PM |
| `GET /pm/users/:id/growth` (one user's level, XP, streak and held badges, for a profile screen; any user of the workspace, archived ones too) | PM |
| `GET /me/growth/insights` (`week`: the Sunday-to-Saturday streak days; `xpBySource`: AWARDED XP per source; `kudosXp`: XP of each received kudos) | user |
| `GET /me/growth` (level, `nextLevel` and `xpToNext`), `GET /me/xp-events?cursor=&limit=` (no `flag`: "Suspicious exchange" is a PM's information) | user |

## Ports and stand-ins

Where another module cannot be used yet, a port has a stand-in. Swap the provider in
`growth-core.module.ts`; nothing else changes.

| Port | Real owner | Today |
| --- | --- | --- |
| Notifications (`NOTIFICATIONS`) | notifications | real: the `NotificationsService`, written on the caller's transaction (a failed notice rolls the change back). Notices: Level up, XP decisions, New badge, Badge revoked, Engagement drop |
| Sprint submissions (`SPRINT_SOURCE`) | sprint | real: reads `SprintSubmission` (read only). The sprint module calls `RewardService.recordSprint` (inside the submission's transaction) and `GrowthTriggersService.afterSprint` (after it commits), so XP, the streak and the badges follow a submission. The saved streak also changes with leave (attendance), a PM freeze or the nightly run |
| Leave and holidays (`CALENDAR_SOURCE`) | attendance | real: reads approved `LeaveRequest` days and `PublicHoliday` (read only). The saved streak changes when `GrowthTriggersService.afterStreakChange` (not called by attendance yet), a PM freeze or the nightly run recalculates it |
| Kudos senders (`KUDOS`, IF-04) | engagement | real: engagement's reader |
| Who is signed in (`req.user`, set by the `JwtAuthGuard`: `{ sub, sid, workspaceId, role }`, role `PM` or `USER`) | identity | real: every route runs `JwtAuthGuard` then our `ActorGuard`; no valid token is 401; identity is never read from headers, query or body |

## Paging

XP events, the review queue, the badge catalogue and a badge's holders are paged with `cursor`: 20 rows when no
`limit` is sent, never more than 100.

## Rules for this module

- Business rules live here, not in `apps/web`. Services check the rules; controllers only read the request.
- The caller always comes from the sign-in (`@CurrentActor()`), never from a body or query. Check role and
  PM scope on every route.
- Database access only through `PrismaService`. Never write another module's tables: use its exported service.
- `src/modules/growth-core/index.ts` is the only file other modules may import from.
- Imports between our own files end in `.js` (ESM).

## Tests

```bash
pnpm test                        # unit tests (no database, fakes only): run by CI
pnpm --filter api test:e2e       # real local Postgres (pnpm infra:up, db:deploy, db:seed first); CI runs them too
```

Database tests use their own temporary workspace and users and delete them afterwards. The tests
check the database rules from the `gamification_rules` migration, so apply it locally first.
