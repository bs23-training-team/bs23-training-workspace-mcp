# Web feature: `gamification-core`

**Owner:** E09

XP, levels, streaks, badges, XP history, PM rules and reward review. The PM rules form (`xp-rules-form.tsx`) shows five working fields with a help text each: the module XP daily cap, the streak milestone XP and days, the PM review multiplier and the engagement drop percent. `?tab=trainees&trainee=<id>` on `/pm/gamification` opens that trainee (the link of the Engagement drop notice).

## Suggested layout

```
gamification-core/
├── components/        # React components of this feature
├── api.ts             # calls to the NestJS API, through the web app's own /api path (a rewrite to API_ORIGIN, server side)
├── fixtures.ts        # fake data to build the UI before the API is ready; delete when connected
└── index.ts           # what pages import from this feature
```

## Rules

- Pages in `src/app/...` stay thin: they import from this folder. Route folders are agreed with E01
  (shell owner).
- No business rules here (permissions, scores, XP, approvals): the API decides, the UI shows.
- Shared types come from `@bs23/contracts`; shared building blocks (buttons, tables, dialogs) from
  `src/components/ui` (E10).
- Never put a secret in a `NEXT_PUBLIC_*` variable.
