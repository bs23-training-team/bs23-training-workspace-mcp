# Forgot password and reset by link

**User story:** As a PM or a trainee who forgot the password, I want to get a reset link by email, so that I can choose a new password without asking anyone.

```mermaid
sequenceDiagram
    actor U as PM or Trainee
    participant W as Web /forgot-password and /reset-password
    participant A as API /auth/password/forgot and /reset
    participant G as RateLimitGuard
    participant S as IdentityService
    participant D as DB (AuthToken, Credential, Session)
    participant M as MailService

    U->>W: Enter work email
    W->>A: POST /auth/password/forgot (workEmail)
    A->>G: password-forgot, password-forgot-ip, password-forgot-account
    alt Too many requests
        G-->>W: 429 "Too many attempts. Try again later."
    else Allowed
        G->>S: forgotPassword
        S->>D: Find accounts with this email
        alt Not exactly one account, or account inactive
            S-->>W: 200 "If the account exists, a password reset link will be sent." (nothing is sent)
        else One active account
            S->>D: In one transaction: spend old reset links, create AuthToken PASSWORD_RESET (hash only, 30 minutes)
            S-->>M: Send mail with the link (not awaited)
            S-->>W: 200 same generic message
        end
    end
    W-->>U: Shows "If an account exists for this email, a reset link has been sent. The link expires in 30 minutes." in every case

    U->>W: Open the link, choose a new password twice
    W->>A: POST /auth/password/reset (token, newPassword, confirmPassword)
    A->>S: resetPassword
    S->>D: Find AuthToken by hash
    alt Unknown, wrong type, or already used
        S-->>W: 400 "Invalid or already used reset token."
    else Expired
        S-->>W: 400 "Password reset token has expired."
    else Passwords differ
        S-->>W: 400 "Passwords do not match." (link stays usable)
    else Valid
        S->>D: Transaction: claim the link once, check the account can still sign in
        alt Account archived or removed meanwhile
            S-->>W: 400 "Invalid or already used reset token." (link stays spent)
        else Account active
            S->>D: Update Credential, mustChangePassword = false, end all sessions, write auth event and notice
            S-->>W: 200
            W-->>U: Page shows a done message with a link to /login
        end
    end
```

Notes from the code:

- The reset link is single use, hashed at rest, and valid for 30 minutes (`RESET_TOKEN_TTL_MS`).
- The page for the reset (`ResetPasswordPage`) also checks that both passwords match before it calls the API. The API checks again.
- `POST /auth/password/reset` is limited to 10 per hour per IP (`password-reset`).
- Forgot password is limited by three policies: 5 per hour per IP and email, 20 per hour per IP, 10 per hour per email alone.
- The API only returns the reset token in the response when `IDENTITY_EXPOSE_DEV_TOKENS` is on outside production (a development preview link). By default it travels by email only.
- When the mail provider is disabled the link cannot reach the person. In that case a PM uses the PM reset in [03](03-pm-resets-trainee-password.md).

## Source

- Web: `apps/web/src/features/auth/pages/ForgotPasswordPage.tsx`, `ResetPasswordPage.tsx`, `reset-token.ts`, `api.ts` (`requestPasswordReset`, `resetPassword`)
- API: `POST /auth/password/forgot`, `POST /auth/password/reset` in `identity.controller.ts`; `identity.service.ts` (`forgotPassword`, `resetPassword`); `mail.service.ts`
- DB: `AuthToken`, `Credential`, `Pm`, `User`, `Session`
