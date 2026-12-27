# Sign in, sign out, refresh and session expiry

**User story:** As a PM or a trainee, I want to sign in once and stay signed in safely, so that I can work without typing my password again and so that a lost or stolen session ends by itself.

The web app never holds a token. The API puts an access token (15 minutes) and a refresh token in HttpOnly cookies, and the browser sends them with every call.

## 1. Sign in

```mermaid
sequenceDiagram
    actor U as PM or Trainee
    participant W as Web /login (LoginPage)
    participant A as API POST /auth/login
    participant G as RateLimitGuard
    participant S as IdentityService.login
    participant D as DB (Pm, User, Credential, Session)

    U->>W: Enter ID or email, password, Remember me
    W->>A: POST /api/auth/login (X-Requested-With)
    A->>G: policies login, login-ip, login-account
    alt Too many attempts
        G-->>W: 429 "Too many attempts. Try again later." + Retry-After
        W-->>U: Show the message
    else Allowed
        G->>S: login(identifier, password)
        S->>D: Find Pm by email or User by Trainee ID
        S->>S: Check password (dummy hash when no account)
        alt Unknown account or wrong password
            S-->>W: 401 "Invalid credentials." (same answer for both)
        else Account archived or past departure date
            S-->>W: 401 "This account is inactive. Ask your PM to activate it."
        else Password is correct
            S->>D: Create Session (7 days, or 30 days with Remember me)
            S-->>A: access token + refresh token
            A-->>W: 200 + Set-Cookie bs23_at, bs23_rt (HttpOnly), body has no tokens
            W->>W: markSignedIn, keep the account in memory
            alt Role PM
                W-->>U: Go to /pm/dashboard
            else Trainee with mustChangePassword
                W-->>U: Go to /change-password
            else Trainee
                W-->>U: Go to /trainee/dashboard
            end
        end
    end
    Note over W,A: Body not valid (DTO) gives 400. The API cannot be reached (status 0, 502, 503, 504): the page says "The server is starting. This can take up to a minute."
```

Rate limits (per policy, `apps/api/src/modules/identity/rate-limit.ts`): `login` 10 per 15 min per IP and identifier, `login-ip` 50 per 15 min per IP, `login-account` 10 per 15 min per identifier alone. The counters are rows of the database table `AuthRateLimitBucket` (a hash of the counter key, never a readable IP or identifier), one atomic statement per counted policy, so they survive an API restart and are shared by every API instance; a nightly job deletes the expired rows.

## 2. Every protected call, and the shell guard

```mermaid
flowchart TD
    A[Browser call with cookies] --> B{JwtAuthGuard}
    B -- "No Bearer header and no cookie" --> E1[401 Access token is required]
    B -- "Cookie without X-Requested-With" --> E2[403 missing X-Requested-With header]
    B -- "Token invalid or expired" --> E3[401 Invalid or expired access token]
    B -- "Session ended, expired or other owner" --> E3
    B -- "Account archived or departed" --> E4[Session ended, 401 account is inactive]
    B -- "mustChangePassword and route not allowed" --> E5[403 You must change your password before continuing]
    B -- OK --> C{RolesGuard Roles PM or USER}
    C -- "Role not in the list" --> E6[403 You do not have permission to perform this action]
    C -- OK --> D[Controller method]
    E3 --> R[Web client: POST /auth/refresh once, then repeat the call]
```

The web shell (`app-shell.tsx`) also redirects by session state:

```mermaid
flowchart LR
    S[AppShell role] --> C{Session state}
    C -- checking or unavailable --> W[Stay, show loading or server starting]
    C -- signed-out --> L["/login"]
    C -- "user.role differs from the area" --> H[homeFor user]
    C -- mustChangePassword --> P["/change-password"]
    C -- "Trainee, no submitted first assessment" --> O["/trainee/onboarding"]
    C -- otherwise --> OK[Show the page]
```

## 3. Refresh, the 30-second grace and session expiry

```mermaid
sequenceDiagram
    participant W as Web api-client
    participant A as API POST /auth/refresh
    participant S as IdentityService.refresh
    participant D as DB Session

    W->>A: Any call gets 401
    Note over W: One refresh at a time per tab (promise) and across tabs (Web Lock bs23-api-refresh)
    W->>A: POST /api/auth/refresh (refresh cookie, X-Requested-With)
    A->>S: refresh(token)
    S->>S: Verify refresh JWT
    alt JWT bad, session ended or expired, or account archived
        S-->>W: 401 Invalid or expired refresh token (cookies cleared)
        W->>W: markSignedOut, event bs23:session-ended
        W-->>W: Shell sends the person to /login
    else Token is the current one
        S->>D: Compare-and-swap: new hash becomes current, old hash becomes previous
        S-->>W: 200 new cookies
        W->>A: Repeat the first call once
    else Token is the previous one, less than 30 s after the last rotation (grace)
        S->>D: Rotate again to a new pair, nothing is ended
        S-->>W: 200 new cookies (audit refresh_grace_used)
        W->>A: Repeat the first call once
    else Older token, or previous token after 30 s (replay)
        S->>D: End every session of the account
        S-->>W: 401 (audit refresh_reuse_detected)
        W-->>W: Back to /login
    end
    Note over W,A: Status 400, 401 or 403 from refresh means the session is over. Any other failure (network, 429, 5xx) is "unavailable": the person stays signed in and the app retries.
```

Other facts from the code:

- A refresh that loses a race against a logout, a password change or a reset (the session is gone when it looks again) answers 401 and ends nothing else (audit `refresh_rejected`). A refresh that keeps losing to other refreshes of the same session (three tries) also answers 401 and ends nothing. Only a replayed token ends every session of the account.
- A refresh for an archived or departed account ends that one session and answers 401; the grace never revives it.
- `POST /auth/refresh` is limited to 60 per 15 minutes per IP (`refresh` policy). A 429 is treated as "unavailable", not as "signed out".
- After a reload the app asks `GET /auth/me` (10 second timeout). 401 or 403 means signed out. A timeout or 5xx keeps the loading or "server is starting" screen and repeats the check every 4 seconds, up to 15 times, then shows a "Try again" button.
- The session ends at `Session.expiresAt` (7 days, or 30 days with Remember me), whatever the refresh does.

## 4. Sign out

```mermaid
sequenceDiagram
    actor U as PM or Trainee
    participant W as Web (app shell menu)
    participant A as API POST /auth/logout
    participant D as DB Session

    U->>W: Sign out
    W->>A: POST /api/auth/logout
    A->>D: endedAt = now for this session
    A-->>W: 200 and cookies cleared
    Note over W: If the call fails (session already over) the web signs out locally anyway
    W->>W: markSignedOut, forget the account
    W-->>U: Go to /login
```

There is no route that lists the sessions of an account or signs out one chosen session. A session ends at logout, at a password change (the other sessions) or a password reset, at a PM's reset of a trainee password, or when a refresh token replay is detected.

## Source

- Web: `apps/web/src/lib/api-client.ts`, `apps/web/src/features/auth/api.ts`, `apps/web/src/features/auth/pages/LoginPage.tsx`, `apps/web/src/features/auth/change-password-redirect.ts`, `apps/web/src/features/shell/components/app-shell.tsx`
- API routes: `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` in `apps/api/src/modules/identity/identity.controller.ts`
- Guards: `guards/jwt-auth.guard.ts`, `guards/roles.guard.ts`, `guards/rate-limit.guard.ts`, `rate-limit.ts`
- Service: `identity.service.ts` (`login`, `refresh`, `logout`, `REFRESH_GRACE_MS`), `auth-cookies.ts`
- DB: `Session`, `Credential`, `Pm`, `User`
