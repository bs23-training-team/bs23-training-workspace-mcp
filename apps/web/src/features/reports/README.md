# Web feature: `reports`

**Owner:** E08

Evaluation report views for PMs (`/pm/reports`) and trainees (`/trainee/reports`) covering the 7 report areas, `VisualSummaryCard` metrics & daily late charts, draft/published versioning, and the trainee's published versions (read only, with the browser's print dialog). `Make PDF` and `Print / Save PDF` only open the browser print dialog: the API stores no PDF.

## Layout

```
reports/
├── components/
│   ├── PmReportView.tsx         # PM report editor, draft saving, version viewer, publish & Make PDF (browser print)
│   ├── TraineeReportView.tsx    # The signed-in USER's live report (GET /me/reports/live) beside the published versions (GET /me/reports/published, ?version=<id> opens one)
│   ├── ReportHeader.tsx         # Managed user selector (GET /directory/users), period filters & version picker
│   ├── VisualSummaryCard.tsx    # Progress bars (content, modules mastered), sprint on-time and daily office/meeting late charts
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
