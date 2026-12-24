# Web feature: `reports`

**Owner:** E08

Evaluation report views for PMs (`/pm/reports`) and trainees (`/trainee/reports`) covering the 7 report areas, `VisualSummaryCard` metrics & daily late charts, draft/published versioning, print-friendly `Make PDF`.

## Layout

```
reports/
├── components/
│   ├── PmReportView.tsx         # PM report editor, draft saving, version viewer, publish & PDF actions
│   ├── TraineeReportView.tsx    # The signed-in USER's own live report (GET /me/reports/live)
│   ├── ReportHeader.tsx         # Managed user selector (GET /directory/users), period filters & version picker
│   ├── VisualSummaryCard.tsx    # Progress bars, metrics & daily office/meeting late charts
│   ├── ReportSectionItem.tsx    # Section evidence lines, source badges & PM notes (print-formatted)
│   ├── SectionNav.tsx           # Sticky 7-section index (hidden on print)
├── api.ts                       # API client using shared @/lib/api-client (Bearer auth + token refresh)
├── types.ts                     # Re-exports canonical DTOs from @bs23/contracts
└── index.ts                     # Public exports imported by src/app/**/reports/page.tsx
```

## Rules

- Pages in `src/app/...` stay thin: they import from this folder.
- No business rules here (permissions, period bounds, scores, approvals): the API decides, the UI shows.
- All protected calls go through `@/lib/api-client` (`request`), never custom cookie-based `fetch`.
- Shared types come from `@bs23/contracts`.
- Never put a secret in a `NEXT_PUBLIC_*` variable.
