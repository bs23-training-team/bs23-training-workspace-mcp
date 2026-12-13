# Web feature: `ai-assessment`

**Owner:** E11 (Isfak) · **API:** [apps/api/src/modules/ai-assessment/README.md](../../../../api/src/modules/ai-assessment/README.md)

The screens of the Progress Check. A PM asks the AI for questions on a user's work, keeps the ones they want,
assigns them, and later reads the report. The user takes the assessment with a timer.

## Pages

| Page | Route | Who |
| --- | --- | --- |
| `FinalAssessmentPage` | `/pm/final-assessment` | PM: suggest, review and assign questions; list the assessments; read the report; regrade, close, or take back one that was not started |
| `MyFinalAssessmentPage` | `/trainee/final-assessment` | User: the list, then the timed exam (Start or Continue, then Hand in) |

## Main files

```
ai-assessment/
├── api.ts                         # the calls below, through lib/api-client.ts
├── pages/FinalAssessmentPage.tsx
├── pages/MyFinalAssessmentPage.tsx
└── components/assessment-report.tsx   # the report, the proctoring card and the question type labels
```

API routes used (`api.ts`): `/pm/ai-assessment/questions`, `/pm/ai-assessment/assessments` (list, assign, detail,
`/report`, `/close`, delete) and `/me/final-assessments` (list, detail, `/start`, `/answers`, `/events`, `/submit`).

## How the exam page behaves

- The clock counts down from the `remainingMs` the API returns. At zero the page hands in by itself. If the time
  ran out while the page was closed, opening it hands in at once.
- Answers are saved about every 8 seconds, and once more at hand-in. The seconds spent on the open question are
  counted and saved with it.
- The page reports `AWAY` (the tab is hidden or the window loses focus), `QUESTION_COPY` and `ANSWER_PASTE`. A
  refused or failed event is ignored. The PM sees these in the report. The page tells the user this.

## Environment

None of its own: it calls the API through `lib/api-client.ts`, which sends every request to the web app's own `/api` path (a Next.js rewrite to `API_ORIGIN`, a server-side variable).

## Known limits

- One tab switch sends two `AWAY` events (`visibilitychange` and `blur`).
- The checks are only a record for the PM: the page cannot stop copying, pasting or leaving.
- The user never receives the right options. All grading and the report are done by the API.
