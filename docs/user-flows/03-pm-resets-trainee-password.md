# PM resets a trainee password and the forced password change

**User story:** As a PM, I want to set a temporary password for a trainee who is locked out, so that they can get back in without waiting for an email, and so that they must then choose a password only they know.

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/trainees/:id (ResetPasswordDialog)
    participant A as API POST /auth/accounts/trainees/:userId/reset-password
    participant P as AccountProvisioningService
    participant D as DB
    actor T as Trainee
    participant C as Web /change-password
    participant X as API POST /auth/password/change

    PM->>W: Open the trainee profile, Reset password, confirm
    W->>A: POST (cookies, X-Requested-With)
    Note over A: Guards NoStoreGuard, RateLimitGuard (30 per hour per IP), JwtAuthGuard, RolesGuard PM. Response is Cache-Control no-store.
    alt Not signed in
        A-->>W: 401
    else Signed in as a trainee
        A-->>W: 403
    else Too many resets
        A-->>W: 429
    else PM
        A->>P: resetTraineePassword(actor, userId)
        P->>D: Find User in the same workspace
        alt PM id, unknown id, or another workspace
            P-->>W: 404 "Trainee not found."
        else Trainee archived or past departure
            P-->>W: 409 "This account is inactive. Activate it before you reset its password."
        else Another reset runs for this trainee
            P-->>W: 409 "A reset for this trainee is already in progress."
        else OK
            P->>D: One transaction: new Credential hash, mustChangePassword = true, end sessions, spend reset links and the notice
            P-->>W: 200 temporaryPassword (only here, never logged)
            W-->>PM: Show the password once, Copy button, only Done closes the dialog
        end
    end

    PM->>T: Gives the password in person or on a private channel
    T->>W: Sign in with the temporary password
    Note over W: Login works, the session is created, mustChangePassword is true
    W-->>T: Go to /change-password
    Note over X: Any other route answers 403 "You must change your password before continuing" (JwtAuthGuard). Only routes marked AllowMustChangePassword work: logout, me, password/change, sessions.
    T->>C: Current password, new password twice
    C->>X: POST /auth/password/change
    alt Current password wrong
        X-->>C: 401 "Current password is incorrect."
    else Passwords differ
        X-->>C: 400 "Passwords do not match."
    else New equals current
        X-->>C: 400 "New password must be different from the current password."
    else Password changed meanwhile
        X-->>C: 409 "Your password was changed meanwhile. Sign in again."
    else OK
        X->>D: New hash, mustChangePassword = false, spend reset links, end the other sessions, notice
        X-->>C: 200
        C->>C: GET /auth/me, then go to the trainee home
    end
```

The new PM or trainee created in [04](04-pm-creates-accounts-and-teams.md) has `mustChangePassword = true` too, so the same forced change applies at the first sign-in.

## Source

- Web: `apps/web/src/features/directory/pages/UserProfilePage.tsx` (opens the dialog), `components/reset-password-dialog.tsx`, `reset-password-state.ts`; `apps/web/src/features/auth/pages/ChangePasswordPage.tsx`, `change-password-redirect.ts`, `api.ts` (`changePassword`)
- API: `POST /auth/accounts/trainees/:userId/reset-password`, `POST /auth/password/change` in `identity.controller.ts`; `account-provisioning.service.ts` (`resetTraineePassword`); `identity.service.ts` (`changePassword`); `guards/no-store.guard.ts`, `guards/jwt-auth.guard.ts` (`AllowMustChangePassword`)
- DB: `Credential`, `User`, `Session`, `AuthToken`, `Notification` (through `recordAccountNotice` in `account-notices.ts`)
