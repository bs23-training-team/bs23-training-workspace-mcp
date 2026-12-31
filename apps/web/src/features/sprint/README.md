# Web feature: `sprint`

Trainee Daily Sprint, PM team sheet with week tabs, code quality view. There is no meeting banner any more.

## Suggested layout

```
sprint/
├── components/        # React components of this feature
├── api.ts             # calls to the NestJS API, through the web app's own /api path (a rewrite to API_ORIGIN, server side)
├── fixtures.ts        # fake data to build the UI before the API is ready; delete when connected
└── index.ts           # what pages import from this feature
```

## Rules

- Pages in `src/app/...` stay thin: they import from this folder. Route folders are agreed with the maintainers
  (shell owner).
- No business rules here (permissions, scores, XP, approvals): the API decides, the UI shows.
- Shared types come from `@bs23/contracts`; shared building blocks (buttons, tables, dialogs) from
  `src/components/ui`.
- Never put a secret in a `NEXT_PUBLIC_*` variable.
