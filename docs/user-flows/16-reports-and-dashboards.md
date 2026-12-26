# Evaluation reports and dashboards

**User story:** As a PM, I want to prepare, edit and publish an evaluation report for a trainee, and see a dashboard of all trainees, so that I can follow and judge their progress. As a trainee, I want to read my own live report and the versions my PM published for me, so that I know where I stand and can keep a copy.

## PM prepares, edits and publishes a report

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/reports (PmReportView)
    participant A as API /pm/reports (Roles PM)
    participant S as ReportsService
    participant D as DB (Report, ReportVersion, Notification)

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
        S->>D: One transaction: markVersionPublished (publishedAt, publishedBy) and one notice "Report published" for the trainee (link /trainee/reports?version=VERSION_ID)
    end
    PM->>W: Make PDF
    W->>W: The browser print dialog (window.print), titled with the trainee's name and the period. The API stores no file and has no route for it.
```

The "Proctoring result" section of the data lists the skill quiz proctoring warnings (review signals, not proof). The "Courses result" section lists the assigned courses, the content completion and the modules mastered. The old course quiz lines (assessments in the period, one line per attempt, integrity events) and the "Assessment Average" card were removed (E11): the tables they read were never written, so they always showed nothing. The "Open assessment appeals" line was removed with the unused Appeal feature (E11): nothing ever created an appeal, so it always showed 0.

## Trainee reads reports

```mermaid
flowchart LR
    T["Trainee on /trainee/reports"] --> LV["GET /me/reports/live: skill result, courses, XP and level since the onboarding date"]
    LV --> N["Only the trainee's own data, live. No PM notes and no drafts."]
    T --> PL["GET /me/reports/published: the versions a PM published for this trainee, newest first (a draft is never listed)"]
    PL --> PV["GET /me/reports/published/:versionId: one version, read only, with its sections and PM notes. 404 for a draft or another trainee's version."]
    PV --> PR["Print / Save PDF: the browser print dialog on the published version"]
    NB["Notice 'Report published' (bell) when a PM publishes: its link /trainee/reports?version=VERSION_ID opens that version"] --> PV
```

## Dashboards

```mermaid
flowchart TD
    P["PM opens /pm/dashboard"] --> P1["GET /dashboard/pm: sprint submissions, course assignments, assessment versions, holidays (Roles PM). No exam figures: they read tables nothing wrote (E11)."]
    P --> P2["AI tasks card: GET /pm/ai-tasks/summary (waiting, in progress, failed), link to /pm/ai-tasks"]
    P --> P3["GET /dashboard/pm/user-summaries?ids=... for the table rows"]
    T["Trainee opens /trainee/dashboard"] --> T1["GET /dashboard/me: profile, roadmap progress, attendance days, final assessments (a result only after the PM confirmed it) (Roles USER). No skill assessment block: it read the same unused tables (E11)."]
    T --> T2["404 User not found. if the trainee row is missing"]
    T --> T3["Links to the current course, My Progress Check, ERP attendance"]
```

## Source

- Web: `apps/web/src/features/reports/components/PmReportView.tsx`, `TraineeReportView.tsx`, `api.ts`; `apps/web/src/app/pm/reports/page.tsx`, `trainee/reports/page.tsx`; `features/dashboard/pages/PmDashboardPage.tsx`, `TraineeDashboardPage.tsx`, `api.ts`; `features/ai-tasks/components/ai-tasks-card.tsx`
- API routes: `GET /pm/reports`, `POST /pm/reports/prepare`, `POST /pm/reports/:id/versions`, `GET /pm/reports/:id/versions/:versionId`, `POST /pm/reports/:id/publish`, `GET /me/reports/live`, `GET /me/reports/published` and `GET /me/reports/published/:versionId` (`reports/reports.controller.ts`). `POST /pm/reports/:id/versions/:versionId/pdf` was removed (E11): it only wrote a record with a made-up path; `GET /dashboard/pm`, `/dashboard/pm/user-summaries`, `/dashboard/me` (`dashboard/dashboard.controller.ts`)
- Services: `reports/reports.service.ts`, `reports.repository.ts`, `dashboard/dashboard.service.ts`, `user-summary.service.ts`
- DB: `Report`, `ReportVersion`, `Notification`, and read-only: `SprintSubmission`, `CourseAssignment`, `ExpertiseVersion`, `FinalAssessment`, `Attendance`
