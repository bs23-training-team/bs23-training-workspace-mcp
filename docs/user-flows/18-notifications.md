# Notifications (bell and PM preferences)

**User story:** As a PM or a trainee, I want a bell that tells me what needs me, with a link to the right page, so that I do not have to look for work. As a PM, I want to switch off groups of notices I do not need.

```mermaid
sequenceDiagram
    participant E as Any module (assessment, attendance, course, XP, AI tasks, identity)
    participant N as NotificationsService
    participant D as DB Notification
    actor U as PM or Trainee
    participant W as Web bell (NotificationBell in the app shell)
    participant A as API /notifications (Roles PM or USER)

    E->>N: notifyUser, notifyPm or notifyAllPms, inside the transaction that changed something
    N->>N: The category must be a known type for that audience (PM types for PMs, user types for users). Otherwise it throws.
    N->>D: Insert one row per person (title, message, link)
    loop Every 20 seconds
        W->>A: GET /notifications/unread-count
    end
    U->>W: Open the bell
    W->>A: GET /notifications?limit=N
    Note over A: A PM does not see the groups switched off in Settings. Some types are always shown.
    U->>W: Click a notice
    W->>A: PATCH /notifications/:id/read (204)
    W-->>U: unverified: the bell opens the link of the notice
    U->>W: Mark all as read
    W->>A: PATCH /notifications/read-all (204)
```

## PM preferences

```mermaid
flowchart LR
    S["PM on /pm/settings (NotificationPreferencesCard)"] --> G["GET /notifications/preferences: every group with its state (no row means on, a locked group is always on)"]
    S --> P["PUT /notifications/preferences: one NotificationPreference row per switched group"]
    P --> H["Hidden groups leave the list, the unread count and Mark all as read. The notices stay unread and come back when the group is switched on."]
```

A trainee has no preferences and always gets every notice. Preference routes are `@Roles('PM')`: a trainee gets 403.

Who writes notices (examples verified in code): About you submitted, course ready, AI task failed, Progress Check assigned and handed in, Final assessment result, XP decisions, kudos, password change and reset (security category), course assigned, Leave requested (to every PM when a trainee asks for leave), Leave decided (to the trainee, with the PM's note) and Retake decided (to the trainee). The leave and retake notices are saved in the same transaction as the request or the decision (see [15](15-attendance-leave-and-reconciliation.md) and [08](08-skill-assessment-grading-suggestions-and-tracker.md)). A retake request is not a stored notice: the bell and the PM Assessment page work it out when they are read.

The sprint has no notice of its own except the "XP decisions" notice a trainee gets when a PM reverses the on-time sprint XP. The categories "Sprint awaiting review" and "Sprint verified" were removed (E11): nothing ever sent them, and the PM settings list lost their check box (it has six). A notice or a saved switch that still carries one of those two names loads as before: an unknown category in an old row is shown as it is and does not break the list.

Four more categories were removed (E11) for the same reason, nothing ever sent them: "Appeal", "Retake request", "Course request decided" and "DS meeting scheduled". The PM settings list still has six check boxes: two of the four lived inside the "Skill analysis assessment" box and the other two were notices for trainees, which have no check box. "Course request" (a trainee asks for a course) stays. Old rows with the four names load in the same way.

## Source

- Web: `apps/web/src/features/notifications/components/notification-bell.tsx` (20 second poll), `notification-preferences-card.tsx`, `api.ts`; `features/shell/pages/SettingsPage.tsx`
- API: `GET /notifications`, `GET /notifications/unread-count`, `PATCH /notifications/read-all`, `PATCH /notifications/:id/read` (`notifications/notifications.controller.ts`); `GET` and `PUT /notifications/preferences` (`notification-preferences.controller.ts`)
- Services: `notifications.service.ts`, `notification-bell.service.ts`, `notification-preference.service.ts`; types in `packages/contracts` (`NOTIFICATION_TYPES`)
- DB: `Notification`, `NotificationPreference`
