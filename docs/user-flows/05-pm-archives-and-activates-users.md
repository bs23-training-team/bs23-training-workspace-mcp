# PM archives and activates users, and the departure-date job

**User story:** As a PM, I want to archive a trainee who left and bring them back later, so that people who left cannot sign in, but their records are kept.

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/trainees/:id and /pm/archive
    participant A as API /directory/users/:userId/archive or /activate
    participant S as UserArchiveService or UserActivateService
    participant D as DB (User, FeedbackVersion)
    actor T as Archived trainee
    participant G as JwtAuthGuard

    PM->>W: Archive (reason and a note)
    W->>A: POST /directory/users/:userId/archive
    Note over A: Guards JwtAuthGuard, RolesGuard PM
    A->>S: archiveUser
    alt No reason, no note, or note too long
        S-->>W: 400 "Choose a reason." or "Write a note: why is this user archived?" or the note limit
    else Unknown user
        S-->>W: 404 "User not found."
    else Already archived (or another PM did it first)
        S-->>W: 409 "This user is already archived."
    else OK
        S->>D: archivedAt = now and a FeedbackVersion row "Archived - reason. note"
        S-->>W: 200 the profile
    end

    T->>G: Next request or sign-in
    G-->>T: 401 "This account is inactive. Ask your PM to activate it." (the session is ended)

    PM->>W: Activate (new departure date if needed)
    W->>A: POST /directory/users/:userId/activate
    A->>S: activateUser
    alt Unknown user
        S-->>W: 404
    else Not archived
        S-->>W: 409 "This user is not archived."
    else No usable departure date after today
        S-->>W: 400 "Set a new departure date after today to bring this user back."
    else OK
        S->>D: archivedAt = null, new departureDate, FeedbackVersion row "Activated. Departure date ..."
        S-->>W: 200 the profile
    end
```

The archived list is `GET /directory/archive` (`/pm/archive`).

## Departure-date job

A trainee whose departure date has passed is refused by the guard at once (`isUserInactive` in `identity/account.ts`), even before any job runs. A job inside the API makes the data match:

```mermaid
flowchart TD
    CRON["API scheduler: ARCHIVE_DEPARTED_CRON, every day at 00:05 Asia/Dhaka"] --> LIFE["AccountLifecycleService.archiveDepartedUsers"]
    LIFE --> B["Batches of 200 users with departureDate before today"]
    B --> TX[("Transaction: archivedAt = now, sessions ended, unused reset links spent")]
    TX --> N["Logs: Archive departed users: done in N ms (archived=N)"]
```

The job is not an HTTP route. `SCHEDULED_JOBS=off` turns every scheduled job off (see `apps/api/README.md`, "Background jobs"). Running it twice, or from two API instances at once, is safe: every write is conditional on `archivedAt IS NULL` and `endedAt IS NULL`.

## Source

- Web: `apps/web/src/features/directory/components/archive-user-dialog.tsx`, `activate-user-dialog.tsx`, `pages/ArchivePage.tsx`, `pages/UserProfilePage.tsx`
- API: `POST /directory/users/:userId/archive` (`user-archive.controller.ts`, `user-archive.service.ts`), `POST /directory/users/:userId/activate` (`user-activate.*`), `GET /directory/archive` (`archive.controller.ts`)
- Job: `apps/api/src/scheduler/scheduled-jobs.service.ts`, `identity/account-lifecycle.service.ts`, `identity/lifecycle.ts`
- Guard: `identity/guards/jwt-auth.guard.ts`, `identity/account.ts` (`signInBlockMessage`)
- DB: `User`, `FeedbackVersion`, `Session`, `AuthToken`
