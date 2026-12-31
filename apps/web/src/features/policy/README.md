# Web feature: `policy`

**API:** [apps/api/src/modules/policy/README.md](../../../../api/src/modules/policy/README.md)

The company policy. Every signed-in user reads the published policy; a PM uploads a PDF, fixes the text the
API read from it, and publishes.

## Pages

| Route | Who | What |
| --- | --- | --- |
| `/trainee/policy` | every user | The published policy: title, version and date, a contents list, the sections in order. |
| `/pm/policy` | PM | The same view, plus three tabs: published policy, upload and review a draft, version history. |

The PM tools are only shown on `/pm/policy`. That is a convenience: the API refuses every PM route for a user
(`403`), so hiding them is not the protection.

## The reading view

- Sections are React elements built from the content JSON. Text is always rendered as text; there is no
  `dangerouslySetInnerHTML`. A draft preview and the user page use the same component (`policy-reader.tsx`).
- Body text is Source Serif 4, headings are Inter (`fonts.ts`, `next/font`, self-hosted at build time). The article
  is about 68 characters wide with a line height of 1.75.
- A sticky contents list highlights the section being read; on a phone it is a collapsible block above the text.
  A thin progress bar follows the scroll. Printing hides both and uses the full page width.
- Loading shows a skeleton, an error shows the API's message with Retry, and nothing published shows
  "No policy has been published yet".
- The app has no dark mode yet, so there is none here. The colours come from the shared tokens, so a theme
  added to the shell later reaches this page too.

## PM tools

- **Upload:** drag and drop or choose a PDF. The browser checks the type and size for fast feedback; the API
  checks the real bytes and limits. Progress comes from `XMLHttpRequest` (`fetch` cannot report upload progress),
  see `uploadDraft` in `api.ts`.
- **Review:** edit the title, each section's heading and text, delete blocks or sections, move sections up or
  down. Save, look at the preview, then Publish. Publishing needs saved changes and asks for confirmation,
  naming the version and the one it replaces.
- **History:** every version with its status, a button to review a draft, **Activate** (roll back to an archived
  version, with a confirmation) and **Original PDF** (download).

Extraction is heuristic: tables, multi-column pages and images are not kept, and scanned PDFs are refused. The
upload screen says so, and the review step exists for that reason.

## Layout

```
policy/
├── api.ts                  # the only place that calls the API (uploadDraft uses XMLHttpRequest)
├── hooks.ts                # useLoad: loading / error / data
├── content-edit.ts         # pure helpers: move, remove, tidy before save, reading position
├── fonts.ts                # next/font
├── components/             # policy-reader, published-policy, policy-skeleton, policy-upload, draft-editor, version-history
└── pages/                  # PolicyPage (users), PmPolicyPage (PM)
```

## Known limits

- The web has no test runner yet, so there are no component tests. This feature was checked by type check, lint,
  a production build and a scripted browser run against the real API.
- On the user side, the shell's existing first-assessment gate applies: a user who has not completed the first
  assessment is sent to `/trainee/onboarding` from every `/trainee/*` page, this one included.
