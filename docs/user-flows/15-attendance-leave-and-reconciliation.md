# Attendance, leave requests and reconciliation

**User story:** As a trainee, I want to see my attendance, ask for leave and ask for a correction when a record is wrong, so that my attendance is right. As a PM, I want to decide leave, resolve corrections and enter a missing record, so that the attendance of the team is right.

```mermaid
sequenceDiagram
    actor T as Trainee
    participant W as Web /trainee/erp (ErpPage, tabs Leave, ERP, Reconciliation)
    participant A as API /attendance, /leave, /reconciliation
    participant S as Attendance services
    participant D as DB (Attendance, LeaveRequest, LeaveDecision, ReconciliationRequest, Notification)
    actor PM
    participant PW as Web /pm/attendance (PmAttendancePage)

    T->>W: Open the ERP tab
    W->>A: GET /attendance/erp (from, to) and GET /attendance/meetings
    Note over A: Roles PM or USER. A trainee reads only the own data (traineeId is ignored). A PM must give traineeId.
    alt PM without traineeId
        A-->>PW: 400 "traineeId is required for a PM."
    else PM asks for a user outside the workspace
        A-->>PW: 403 "You do not have access to this trainee."
    else OK
        A-->>W: The stored ERP attendance and the meeting records
    end

    T->>W: Request leave (dates, type, reason)
    W->>A: POST /leave (Roles USER)
    alt Date not valid, end before start, type not Personal, Annual or Other approved, reason empty
        A-->>W: 400 with the reason
    else Overlaps a pending or approved request
        A-->>W: 409 "You already have a pending or approved leave request in these dates."
    else OK
        S->>D: One transaction: LeaveRequest PENDING and a notice "Leave requested" to every PM of the workspace (link /pm/attendance?tab=leave)
    end
    PM->>PW: Decide a leave request
    PW->>A: PATCH /leave/:id/decision (approve true or false, note)
    alt No approve boolean, or no note
        A-->>PW: 400
    else Unknown request
        A-->>PW: 404 "Leave request not found."
    else Already decided
        A-->>PW: 409 "This leave request has already been decided."
    else OK
        S->>D: Transaction: status APPROVED or DECLINED, a LeaveDecision row and a notice "Leave decided" to the trainee (approved or declined, the dates and the PM's note, link /trainee/erp?tab=leave)
    end

    T->>W: Request a correction (dates, reason)
    W->>A: POST /reconciliation (Roles USER)
    alt No date, a future date, a duplicate date, or no reason
        A-->>W: 400 with the reason
    else A date is already in an open request
        A-->>W: 409 "One of these dates is already in an open reconciliation request."
    else OK
        S->>D: ReconciliationRequest OPEN
    end
    PM->>PW: Resolve it
    PW->>A: PATCH /reconciliation/:id/resolve
    A-->>PW: 404 "Reconciliation request not found." or 409 "This reconciliation request is already resolved."

    PM->>PW: Enter a missing record
    PW->>A: POST /attendance/manual (traineeUserId, date, entry, exit)
    alt Not a PM
        A-->>PW: 403 "Only a PM can enter attendance."
    else Missing fields, exit not after entry, a future date, a weekend, a public holiday, or outside the training period
        A-->>PW: 400 with the reason
    else A record already exists for that date
        A-->>PW: 409 "A record already exists for this date. Use a reconciliation request instead."
    else OK
        S->>D: Attendance row entered by the PM
    end
```

The two leave notices are saved in the same transaction as the request or the decision, so a notice that fails undoes the request or the decision. A PM who switched the "Leave requested" group off in Settings does not see the notice in the bell (the row is still saved). The notice link opens the "Leave requests" tab of the PM page and the "Leave" tab of the trainee page.

## Where the ERP data comes from

The ERP attendance and the public holidays are read from the API's own tables. `ErpSyncService.run` fills them from an ERP client (`dummy` or `http`, chosen by configuration in `erp/erp.module.ts`):

```mermaid
flowchart TD
    B["API starts: AttendanceDevBootstrap (only when ERP_PROVIDER is dummy, NODE_ENV is not production, ATTENDANCE_DUMMY_BOOT is not false)"] --> R["ErpSyncService.run"]
    R --> C{"A sync is already running?"}
    C -- Yes --> E["409 An ERP sync is already running"]
    C -- No --> F["Fetch attendance and holidays from the ERP client, SyncRun row"]
    F --> M["Map ERP ids through IdentityMapping, upsert Attendance and PublicHoliday, keep manual entries"]
    M --> OK["SyncRun SUCCEEDED, or FAILED with the error"]
```

No HTTP route and no scheduled job that starts a sync outside this development bootstrap exists in the code (unverified how a production sync is started).

## Source

- Web: `apps/web/src/features/attendance/pages/ErpPage.tsx`, `PmAttendancePage.tsx`, `components/erp-attendance-table.tsx`, `meeting-records-table.tsx`, `api.ts`
- API routes: `GET /attendance/erp`, `GET /attendance/meetings`, `POST /attendance/manual`, `POST /leave`, `GET /leave/mine`, `GET /leave`, `PATCH /leave/:id/decision`, `POST /reconciliation`, `GET /reconciliation/mine`, `GET /reconciliation`, `PATCH /reconciliation/:id/resolve` (`attendance/*.controller.ts`)
- Services: `attendance.service.ts`, `leave/leave.service.ts`, `reconciliation/reconciliation.service.ts`, `manual/manual-attendance.service.ts`, `meetings/meetings.service.ts`, `sync/erp-sync.service.ts`, `sync/dev-bootstrap.service.ts`, `erp/erp.module.ts`
- DB: `Attendance`, `PublicHoliday`, `LeaveRequest`, `LeaveDecision`, `ReconciliationRequest`, `SyncRun`, `IdentityMapping`, `DsSheetCell`, `Notification`
