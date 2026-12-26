# Evaluation reports and dashboards

**User story:** As a PM, I want to prepare, edit and publish an evaluation report for a trainee, and see a dashboard of all trainees, so that I can follow and judge their progress. As a trainee, I want to read my own live report, so that I know where I stand.

## PM prepares, edits and publishes a report

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/reports (PmReportView)
    participant A as API /pm/reports (Roles PM)
    participant S as ReportsService
    participant D as DB (Report, ReportVersion, ReportFile)

    PM->>W: Pick a trainee and a period (full, or a start and end)
    W->>A: GET /pm/reports (userId, periodType, periodStart, periodEnd)
    alt Trainee not in the PM's workspace
        A-->>W: 403 "This user is not in your scope"
    else OK
        A-->>W: The data of the period (attendance, sprint, courses, assessments)
    end
    PM->>W: Prepare the report
    W->>A: POST /pm/reports/prepare
    alt Period is outside the training period
        A-->>W: 400 "Outside the training period (start - end)."
    else A report for this period exists
        A-->>W: The existing report (no duplicate)
    else New
        S->>D: Report
        A-->>W: The report
    end
    PM->>W: Edit the sections, Save
    W->>A: POST /pm/reports/:id/versions
    S->>D: A new draft ReportVersion each time (v1.0, v2.0, ...)
    A-->>W: 404 "Report not found in your scope." for another workspace
    PM->>W: Publish
    W->>A: POST /pm/reports/:id/publish
    alt Latest version already published
        A-->>W: The published version (nothing new)
    else Latest is a draft
        S->>D: markVersionPublished (publishedAt, publishedBy)
    end
    PM->>W: Download or print
    W->>A: POST /pm/reports/:id/versions/:versionId/pdf
    S->>D: ReportFile row (the file path and who generated it)
    W->>W: Then the browser print dialog (window.print)
```

The "Proctoring result" section of the data lists the skill quiz proctoring warnings and the course assessment integrity events (review signals, not proof). The "Open assessment appeals" line was removed with the unused Appeal feature (E11): nothing ever created an appeal, so it always showed 0.

## Trainee reads reports

```mermaid
flowchart LR
    T["Trainee on /trainee/reports"] --> LV["GET /me/reports/live: skill result, courses, assessment results, XP and level since the onboarding date"]
    LV --> N["Only the trainee's own data, live. No PM notes and no drafts. The published versions are not shown to the trainee."]
```

## Dashboards

```mermaid
flowchart TD
    P["PM opens /pm/dashboard"] --> P1["GET /dashboard/pm: sprint submissions, course assignments, attempts, assessment versions, holidays (Roles PM)"]
    P --> P2["AI tasks card: GET /pm/ai-tasks/summary (waiting, in progress, failed), link to /pm/ai-tasks"]
    P --> P3["GET /dashboard/pm/user-summaries?ids=... for the table rows"]
    T["Trainee opens /trainee/dashboard"] --> T1["GET /dashboard/me: profile, roadmap progress, attendance days, final assessments (a result only after the PM confirmed it), question sets and attempts (Roles USER)"]
    T --> T2["404 User not found. if the trainee row is missing"]
    T --> T3["Links to the current course, My Progress Check, ERP attendance"]
```

## Source

- Web: `apps/web/src/features/reports/components/PmReportView.tsx`, `TraineeReportView.tsx`, `api.ts`; `apps/web/src/app/pm/reports/page.tsx`, `trainee/reports/page.tsx`; `features/dashboard/pages/PmDashboardPage.tsx`, `TraineeDashboardPage.tsx`, `api.ts`; `features/ai-tasks/components/ai-tasks-card.tsx`
- API routes: `GET /pm/reports`, `POST /pm/reports/prepare`, `POST /pm/reports/:id/versions`, `GET /pm/reports/:id/versions/:versionId`, `POST /pm/reports/:id/publish`, `POST /pm/reports/:id/versions/:versionId/pdf`, `GET /me/reports/live` (`reports/reports.controller.ts`); `GET /dashboard/pm`, `/dashboard/pm/user-summaries`, `/dashboard/me` (`dashboard/dashboard.controller.ts`)
- Services: `reports/reports.service.ts`, `reports.repository.ts`, `dashboard/dashboard.service.ts`, `user-summary.service.ts`
- DB: `Report`, `ReportVersion`, `ReportFile`, and read-only: `SprintSubmission`, `CourseAssignment`, `Attempt`, `ExpertiseVersion`, `FinalAssessment`, `Attendance`
