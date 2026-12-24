# Profiles, directory, search, feedback and export

**User story:** As a PM, I want to find a trainee, read their profile, leave versioned feedback and export the user list, and as a trainee or PM I want to keep my own display name, bio and photo up to date, so that people can be found and recognised and the PM has one place to see who is in the workspace.

## PM: list, search, open a profile, feedback, export

```mermaid
sequenceDiagram
    actor PM
    participant U as Web /pm/users (UsersPage)
    participant H as Web header (PmSearch)
    participant P as Web /pm/trainees/:id (UserProfilePage)
    participant A as API /directory (JwtAuthGuard, RolesGuard Roles PM)
    participant S as Directory services
    participant D as DB

    PM->>U: Open the user list
    U->>A: GET /directory/users?page and pageSize and filters (position, resource, text)
    alt A query value given twice or not a number or not a known option
        A-->>U: 400 "... must be given once, as text." or "... must be a whole number." or "... must be one of: ..."
    else Not a PM
        A-->>U: 403 "PM role is required."
    else OK
        S->>D: Active users of this workspace, one page
        A-->>U: Page of users
        U->>A: GET /directory/skills (for the skill filter)
        U->>A: GET /dashboard/pm/user-summaries?ids=... (progress figures per listed user)
    end

    PM->>H: Type in the header search box
    Note over H: Waits 250 ms after the last key, a newer text wins over an older answer
    H->>A: GET /directory/search?q=text
    S->>D: Name or User ID contains the text (not email), active and archived users, at most 6
    A-->>H: Items with an archived flag, empty list for empty text
    PM->>H: Pick a result
    H->>P: Go to /pm/trainees/:userId

    P->>A: GET /directory/users/:userId
    alt User not found
        A-->>P: 404 "User not found."
    else OK
        A-->>P: Personal information and the feedback history
        P->>A: GET /assessment/users/:id/skill-profile, GET /learning/users/:id/roadmap, GET /pm/sprint/users/:id/summary and /board
    end

    PM->>P: Save feedback
    P->>A: POST /directory/users/:userId/feedback (text)
    alt Empty text
        A-->>P: 400 "Feedback cannot be empty."
    else Starts with the system prefix
        A-->>P: 400 "Feedback cannot start with ..."
    else Longer than the limit
        A-->>P: 400 "Feedback must be at most N characters."
    else User not found
        A-->>P: 404 "User not found."
    else Someone saved a newer version at the same moment
        A-->>P: 409 "Feedback was changed by someone else. Reload and try again."
    else OK
        S->>D: Insert a new feedback version (older versions stay)
        A-->>P: The new version
    end

    PM->>U: Export all user info
    U->>A: GET /directory/export/users
    S->>D: Every active user (filters are ignored), with skills and current teams
    A-->>U: rows
    U-->>PM: The browser builds all_users_DATE.xlsx and shows "Exported all user info."
```

Edit, archive, activate, reset password and teams from the same profile page are in files 03, 04 and 05.

## Own profile: trainee and PM

```mermaid
sequenceDiagram
    actor Me as Trainee or PM
    participant W as Web /trainee/profile (ProfilePage) or /pm/settings (PmProfileCard)
    participant A as API /directory/me (Roles USER) or /directory/pm-me (Roles PM)
    participant D as DB

    Me->>W: Open the profile
    W->>A: GET /directory/me (trainee) or GET /directory/pm-me (PM)
    alt Archived user or unknown id
        A-->>W: 404 "User not found." or "PM not found."
    else OK
        A-->>W: Name, bio, photo, read-only account facts
    end
    Me->>W: Save name and bio
    W->>A: PUT /directory/me or /directory/pm-me (name, bio)
    alt Empty name
        A-->>W: 400 "Display name cannot be empty."
    else Name or bio too long
        A-->>W: 400 "Display name must be at most N characters." or "Bio must be at most N characters."
    else OK
        A->>D: Update name and bio
        A-->>W: The saved profile
    end
    Me->>W: Choose a picture (the web shrinks it first)
    W->>A: PUT /directory/me/photo or /directory/pm-me/photo (dataUrl)
    alt Not a JPG, PNG or WebP data URL
        A-->>W: 400 "Choose a JPG, PNG or WebP image."
    else Larger than 60 KB
        A-->>W: 400 "The picture must be at most 60 KB."
    else OK
        A-->>W: Profile with the new photo
    end
    Me->>W: Remove picture
    W->>A: DELETE /directory/me/photo or /directory/pm-me/photo
```

## Trainee: pick a person for kudos

```mermaid
flowchart TD
    K[Trainee opens the kudos picker] --> P[GET /directory/peers?limit=100 and cursor, Roles USER]
    P --> C{Caller is an active user?}
    C -->|no| E404[404 User not found.]
    C -->|yes| L[Active users of the same resource type, without the caller. Only User ID and name. Keyset paging by User ID]
    L --> N{nextCursor?}
    N -->|yes| P
    N -->|no| DONE[Picker shows the list. Sending the kudos is in 17-engagement-and-gamification.md]
```

## PM: archived users

`/pm/archive` (ArchivePage) calls `GET /directory/archive` and opens a profile with `GET /directory/users/:userId`. Archive and activate are in `05-pm-archives-and-activates-users.md`.

## Source

- Web: `apps/web/src/features/directory/pages/UsersPage.tsx` (list, filters, XLSX export), `UserProfilePage.tsx` (profile, feedback), `ArchivePage.tsx`, `components/pm-search.tsx`, `pm-profile-card.tsx`, `photo-picker.tsx`; `apps/web/src/features/shell/pages/ProfilePage.tsx` (trainee profile); `apps/web/src/features/directory/api.ts`, `profile-parts-api.ts`; `apps/web/src/features/engagement/api.ts` (peers)
- API: `apps/api/src/modules/directory/directory.controller.ts` (`GET /directory/users`), `user-profile.controller.ts` (`GET /directory/users/:userId`), `feedback.controller.ts` and `feedback.service.ts` (`POST /directory/users/:userId/feedback`), `search.controller.ts` and `search.service.ts`, `skills.controller.ts`, `export.controller.ts` and `export.service.ts`, `archive.controller.ts`, `my-directory.controller.ts` and `my-pm-profile.controller.ts` with their services, `photo-data-url.ts`, `peers.controller.ts` and `peers.service.ts`
