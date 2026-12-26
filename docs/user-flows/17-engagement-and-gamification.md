# Engagement and gamification: XP, kudos, quests, badges, streaks, leaderboard

**User story:** As a trainee, I want to earn XP, badges and streaks, thank my peers with kudos and see a leaderboard, so that learning feels rewarded. As a PM, I want to review kudos XP before it counts, take back XP that was given by mistake, and run quests and badges, so that the rewards stay fair.

## Where XP comes from and how a PM decides it

```mermaid
flowchart TD
    S["Trainee submits the sprint on time (flow 14)"] --> E["XpEvent source ON_TIME_SPRINT, status AWARDED at once"]
    ML["Trainee completes the last lesson of a module (flow 12)"] --> C{"Daily module XP cap (default 30 XP)"}
    C -- "Within the cap" --> E5["XpEvent source VERIFIED_MODULE, status AWARDED at once. The topic is also MASTERED."]
    C -- "Over the cap" --> E7["XpEvent source VERIFIED_MODULE, status PENDING with the reason in its evidence. The topic is still MASTERED. A PM decides the whole event."]
    ST["A streak reaches 5, 10, 15 ... days (recomputed after a sprint, a kudos decision, a freeze or by the nightly job)"] --> E8["XpEvent source STREAK_MILESTONE, status AWARDED at once, once per streak and milestone, with a Level up notice when a level is crossed"]
    FA["PM confirms a course final with the verdict READY_FOR_INDUSTRY, 70 points or more (flow 13)"] --> E6["XpEvent source FINAL_ASSESSMENT, status AWARDED at once. A lower verdict gives no XP."]
    K["Trainee sends kudos"] --> E2["XpEvent source KUDOS, status PENDING (HELD when the kudos is suspicious)"]
    Q["PM verifies a quest"] --> E3["XpEvent source QUEST, status AWARDED at once"]
    M["PM adjusts XP by hand (POST /pm/xp-adjustments)"] --> E4["XpEvent source MANUAL_ADJUSTMENT, AWARDED. Refused when the total would go below 0 (422 NEGATIVE_TOTAL)"]
    E --> Q1["PM queue: GET /pm/xp-events"]
    E5 --> Q1
    E6 --> Q1
    E7 --> Q1
    E8 --> Q1
    E2 --> Q1
    Q1 --> D["PM decides: POST /pm/xp-events/:id/decision (award, hold, reject or reverse, with a reason)"]
    D --> MU["Awarding a PENDING or HELD event pays base XP x the PM review multiplier (default 1, rounded half up, at least 1). The decision shows the base, the multiplier and the result. XP that was AWARDED at once is never multiplied."]
    D --> R{"Allowed?"}
    R -- "No reason" --> X1["422 A reason is required."]
    R -- "Unknown event" --> X2["404 XP event not found"]
    R -- "Move not allowed or already decided" --> X3["409 BAD_TRANSITION"]
    R -- "Total would go below 0" --> X4["422 NEGATIVE_TOTAL"]
    R -- OK --> OK["Status changes, an XpReview row and a notice to the trainee (XP awarded, on hold, rejected or reversed). A level threshold crossed adds a Level up notice."]
```

## Kudos

```mermaid
sequenceDiagram
    actor T as Trainee
    participant W as Web /trainee/gamification (KudosPanel)
    participant A as API /kudos, /me/kudos-limits, /directory/peers
    participant S as KudosService
    participant D as DB (Kudos, XpEvent, Notification)

    T->>W: Open Kudos
    W->>A: GET /directory/peers and GET /me/kudos-limits
    T->>W: Pick a person, a category, write a message
    W->>A: POST /kudos (Roles USER)
    alt No message
        A-->>W: 422 "A message is required."
    else To yourself
        A-->>W: 422 "You cannot send kudos to yourself"
    else Unknown category
        A-->>W: 400 "Unknown kudos category"
    else Person not found
        A-->>W: 404 "User not found"
    else Person archived
        A-->>W: 422 "Kudos cannot involve an archived user"
    else Person of another type
        A-->>W: 403 "You can send kudos only to someone of your own type"
    else Weekly send limit reached
        A-->>W: refused "You have reached this week's kudos limit"
    else Sent to this person recently (cooldown)
        A-->>W: refused "You already sent kudos to this person recently"
    else OK
        S->>D: One transaction: Kudos row (suspicious when both sent to each other), XpEvent (amount cut by the weekly cap of XP a person can receive), notice to the receiver, and a notice to every PM when it is suspicious
    end
```

The XP sources in the schema are ON_TIME_SPRINT, VERIFIED_MODULE, FINAL_ASSESSMENT, STREAK_MILESTONE, KUDOS, QUEST and MANUAL_ADJUSTMENT. Every source except KUDOS is `AWARDED` at once, except module XP over the daily cap, which waits as `PENDING`. Each fact pays once: the key of the event is `sprint:<user>:<day>`, `module:<user>:<module>`, `final:<user>:<final assessment>` or `streak:<user>:<first day of the streak>:<length>`, and a second report of the same fact finds the first event and adds nothing, even when a PM reversed that event. Learning reports a module (`LearningService.completeLesson`, in `learning/learning.service.ts`) and the course final confirm reports a final (`FinalAssessmentService.confirm`, in `ai-assessment/final-assessment.service.ts`); both go through growth-core's `RewardService`, and a failure to add the XP is logged and never fails the lesson or the confirm. XP for modules and finals that were completed before this change was not added afterwards.

## PM tools and trainee views

```mermaid
flowchart LR
    PM["PM /pm/gamification"] --> R1["XP rules: GET and PUT /pm/xp-rules (sprint cutoff, XP amounts, kudos limits, and five working fields with a help text each: module XP daily cap, streak milestone XP, milestone days, review multiplier, engagement drop percent)"]
    PM --> R2["Levels: GET /levels, PUT /pm/levels (422 LEVELS_EMPTY when none)"]
    PM --> R3["Badges: POST /pm/badges, POST /pm/badges/:id/retire, POST /pm/badges/:id/awards (special badges need evidence), POST /pm/badge-awards/:id/revoke (needs a reason)"]
    PM --> R4["Streak freezes: POST /pm/streak-freezes (no route lists them)"]
    PM --> R5["Quests: POST /pm/quests, POST /pm/quests/:id/progress, POST /pm/quests/:id/verify"]
    PM --> R6["Growth: GET /pm/growth-summary, GET /pm/users/:id/growth"]
    T["Trainee /trainee/gamification"] --> T1["GET /me/growth, /me/growth/insights, /me/xp-events"]
    T --> T2["GET /badges, /quests, /me/quest-progress"]
    T --> T3["GET /leaderboard, /me/leaderboard-standing, GET and PUT /me/leaderboard-preference"]
```

Automatic behaviours (no screen): after a sprint is submitted, a kudos is decided or a freeze is granted, `GrowthTriggersService` re-checks the streak and the automatic badges after the change is saved and never throws (a failure is logged). The API scheduler runs the nightly streak and badge check (`GrowthTriggersService.nightly`) every night at 00:10 Asia/Dhaka (`NIGHTLY_GROWTH_CRON`; `SCHEDULED_JOBS=off` turns it off): it recalculates every active user's streak (which adds a new streak milestone's XP), re-checks their automatic badges, and logs its eight counts (streaks handled and failed, badges checked and failed, awarded, revoked, drop alerts sent and failed). On a Monday the same job runs the engagement drop check: it compares the AWARDED XP of the last full week (Monday to Sunday) with the week before, and when the week before had XP and the drop is at least the set percent (default 30), every PM of the workspace gets one "Engagement drop" notice for that trainee for that week (it names the trainee and both totals; its link opens that trainee on /pm/gamification). Running the job twice on the same Monday sends nothing twice.

Quest rules from `quests.service.ts`: `POST /pm/quests/:id/verify` is refused with the code `NO_PROGRESS` ("No progress has been recorded for this user") when nothing was recorded; an unknown quest or user is 404 and an archived user 422.

## Source

- Web: `apps/web/src/features/gamification-core/pages/PmGamificationPage.tsx`, `TraineeGamificationPage.tsx`, `components/pm-review-queue.tsx`, `pm-badges.tsx`, `xp-rules-form.tsx`, `my-growth.tsx`; `features/engagement/components/kudos-panel.tsx`, `quests-panel.tsx`, `leaderboard-panel.tsx`, `api.ts`
- API: `growth-core/xp.controller.ts`, `settings.controller.ts`, `streak-badges.controller.ts`; `engagement/kudos.controller.ts`, `quests.controller.ts`, `leaderboard.controller.ts`; `directory/peers.controller.ts`
- Services: `growth-core/xp/xp-review.service.ts`, `review-multiplier.ts`, `reward.service.ts`, `xp-adjustment.service.ts`, `initial-status.ts`, `streak/streak.service.ts`, `alerts/engagement-drop-alert.service.ts`, `badges/badges.service.ts`, `triggers/growth-triggers.service.ts`, `http/growth-error.filter.ts`; `engagement/kudos/kudos.service.ts`, `quests/quests.service.ts`
- DB: `XpEvent`, `XpReview`, `XpRule`, `Kudos`, `Quest`, `QuestProgress`, `Badge`, `BadgeAward`, `Streak`, `StreakFreeze`, `Notification`
