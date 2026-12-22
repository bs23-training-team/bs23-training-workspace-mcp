# PM creates accounts and teams (directory)

**User story:** As a PM, I want to add trainees and other PMs and group trainees into teams, so that people can sign in with the right role and the sprint, report and attendance pages know who belongs where.

There is no public sign-up. The first PM is created by an operator command (`identity/cli/provision-initial-pm.ts`, not an HTTP route). Every other account is created by a signed-in PM.

## Add trainee and add PM

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/users (TraineeForm, AddPmDialog)
    participant A as API POST /auth/accounts/trainees or /auth/accounts/pms
    participant P as AccountProvisioningService
    participant D as DB (User or Pm, Membership, Credential, Notification)
    participant M as MailService

    PM->>W: Fill in the form (ID BS plus 4 digits, name, email, teams, dates, resource, position)
    W->>A: POST (cookies)
    Note over A: Guards RateLimitGuard (60 per hour per IP), JwtAuthGuard, RolesGuard PM
    alt Not signed in
        A-->>W: 401
    else Not a PM
        A-->>W: 403
    else Too many creations
        A-->>W: 429
    else PM
        A->>P: createTrainee or createPm (actor from the token)
        P->>P: Check every field
        alt Invalid field
            P-->>W: 400 with the field message (for example "User ID must be BS followed by four digits.", "Departure date must be in the future.", "One or more teams were not found.")
        else Email or ID already used
            P-->>W: 409 "Email is already in use." or "Trainee ID already exists." or "PM ID already exists."
        else OK
            P->>D: Transaction: create User or Pm, Membership rows for the teams, Credential (temporary password), mustChangePassword = true, auth event and notice
            P-->>M: Send the credentials email (best effort)
            P-->>W: 201 with the new account, the temporary password and emailSent
            W-->>PM: Credentials dialog. It says whether the sign-in email was sent, or to share the details yourself.
        end
    end
```

The new person signs in with the temporary password and is sent to `/change-password` (see [03](03-pm-resets-trainee-password.md)). A trainee who has not yet handed in the first Skill Assessment is then sent to `/trainee/onboarding` (see [06](06-skill-assessment-intake-and-question-set.md)).

## Teams

```mermaid
flowchart TD
    S[PM opens /pm/users] --> L[GET /directory/teams]
    L --> T{PM action}
    T -- Create team --> C[POST /directory/teams]
    T -- Rename --> R["PATCH /directory/teams/:id"]
    T -- Delete --> X["DELETE /directory/teams/:id"]
    C --> C1{Name valid and free}
    C1 -- "Empty or too long" --> E1[400 Enter a team name or Team name must be at most N characters]
    C1 -- "Name exists" --> E2[409 A team with this name already exists]
    C1 -- OK --> D1[(Team row created)]
    R --> R1{Team found and name free}
    R1 -- "No team" --> E3[404 Team not found]
    R1 -- "Name exists" --> E2
    R1 -- OK --> D2[(Team name updated, 204)]
    X --> X1{Team found}
    X1 -- No --> E3
    X1 -- "Linked to other records" --> E4[409 This team is linked to other records and cannot be deleted]
    X1 -- OK --> D3[(Memberships and Team deleted, 204)]
```

## Edit a trainee

`PUT /directory/users/:userId` (from the edit dialog on the trainee profile) changes name, email, onboarding and departure dates, teams, assessment time and marks. The service refuses: missing fields (400), invalid email (400), no team (400), an email that belongs to another account (409), and a custom position after creation (400). A departed trainee gets a new departure date through the activate flow in [05](05-pm-archives-and-activates-users.md).

## Source

- Web: `apps/web/src/features/directory/pages/UsersPage.tsx`, `components/trainee-form.tsx`, `add-pm-dialog.tsx`, `credentials-dialog.tsx`, `teams-tab.tsx`, `edit-user-dialog.tsx`, `api.ts`
- API: `POST /auth/accounts/pms`, `POST /auth/accounts/trainees` (`identity/identity.controller.ts`, `identity/account-provisioning.service.ts`, `identity/account-created-mail.ts`); `GET/POST /directory/teams`, `PATCH/DELETE /directory/teams/:id` (`directory/teams.controller.ts`, `teams.service.ts`); `PUT /directory/users/:userId` (`user-edit.controller.ts`, `user-edit.service.ts`)
- DB: `User`, `Pm`, `Membership`, `Team`, `Credential`, `Notification`
