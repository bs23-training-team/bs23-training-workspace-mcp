# Web feature: `engagement`

**Owner:** E10

Quests, leaderboards, hackathons, kudos.

## Suggested layout

```
engagement/
├── components/        # React components of this feature
├── api.ts             # calls to the NestJS API, through the web app's own /api path (a rewrite to API_ORIGIN, server side)
├── fixtures.ts        # fake data to build the UI before the API is ready; delete when connected
└── index.ts           # what pages import from this feature
```

## Panels (connected to the API)

Pages import these from `@/features/engagement`. Each panel reads through `api.ts` and `hooks.ts`, shows loading,
the API's error message and the data, and keeps no business rule. The old engagement mock functions and the old `Leaderboard` are removed: the PM and trainee
gamification pages use only these panels.

| Panel | Props | What it shows |
| --- | --- | --- |
| `QuestsPanel` | `variant: "user" \| "pm"`, `refreshKey?`, `onXpChanged?` | user: own weekly quests and progress. pm: the "Create weekly quest" form and the progress of every active user. A PM records and verifies for any user of the workspace. `onXpChanged` is called after a verify that paid XP. |
| `SuspiciousKudosAlert` | `refreshKey?` | PM only. The reciprocal kudos exchanges of the week; shows nothing when there are none. |
| `KudosPanel` | `refreshKey?` | Trainee page. Send kudos (the picker lists the people the API offers; the API checks again that the receiver is of the same type), the weekly count and cooldown, and the kudos received. It never says anything about XP: whether an exchange is suspicious or the cap cut the XP is not the sender's to know. |
| `LeaderboardPanel` | `variant: "user" \| "pm"`, `refreshKey?` | Weekly, monthly and all-time boards in the order the API ranks them (the UI never sorts or ranks). user: peers by name, "Hidden user" for people who opted out, "You" for the viewer, plus the setting "Hide my name from the leaderboard". pm: every name, with a note for users who hide from their peers. |

`refreshKey`: change the number to make a panel read again. The "pm" variant of `QuestsPanel` renders two cards (create,
progress) so that they sit in the page's own grid.

## Rules

- Pages in `src/app/...` stay thin: they import from this folder. Route folders are agreed with E01
  (shell owner).
- No business rules here (permissions, scores, XP, approvals): the API decides, the UI shows.
- Shared types come from `@bs23/contracts`; shared building blocks (buttons, tables, dialogs) from
  `src/components/ui` (E10).
- Never put a secret in a `NEXT_PUBLIC_*` variable.
