# API module: `identity`

**Owner:** E01 · **Requirements:** SRS AUTH-01–03, ACCOUNT-01 · PRD US01, US02, US34

Login, PM signup, sessions, sign-out, password/recovery, current user (`/me`), account and photo. Account changes (account created, password changed or reset) write one bell notice in the same transaction (`account-notices.ts`); the `OutboxEvent` table that used to get an extra row was never read and was dropped (E11).

There is no route that lists the sessions of an account or ends one chosen session. A session ends at sign-out, at a password change (the other sessions), at a password reset (by link or by a PM) or when a refresh replay is detected.

## Suggested layout

```
identity/
├── identity.module.ts          # IdentityModule: already registered in src/app.module.ts
├── identity.controller.ts      # HTTP routes (thin: validate input, call the service)
├── identity.service.ts         # business rules (uses PrismaService)
├── dto/                      # request/response classes; shared shapes go to packages/contracts
└── identity.service.spec.ts    # tests (Vitest)
```

## Rules

- Business rules live here, not in `apps/web` (SRS: NestJS owns authority).
- Check role, workspace and record access on every route.
- Talk to another module only through its exported service, never by writing
  to its tables.
- Imports between our own files end in `.js` (ESM): `import { IdentityService } from './identity.service.js';`
- Database models for this module: your section in `apps/api/prisma/schema/` (see its README).

## Authenticated request user (`req.user`)

`JwtAuthGuard` verifies the access token and the live session, then sets `req.user` on the request.
Other modules read the caller's identity from `req.user` and from nothing else (never from headers,
query or body; no `req.user` means 401).

```ts
{
  sub: string;                  // authenticated account ID: Pm.pmId (PM) or User.userId (USER)
  sid: string;                  // ID of the current Session (the one this access token belongs to)
  workspaceId: string;          // the account's workspace
  role: 'PM' | 'USER';         // PM = the Pm table; USER = any User (all four resource types)
}
```

- The type is `AuthUserPayload` in `types.ts`; routes receive it as `AuthenticatedRequest`.
- All four fields are loaded from the database on every request (session, then its owner). The
  `role` and `workspaceId` claims inside the token are never used for authorisation.
- The role is not a column: it is the table the account lives in. `USER` is the login role of
  every `User` (it was called TRAINEE before 2026-11-25); the resource type (TRAINEE, CENTRAL_RND, INDUSTRIAL_ATTACHMENT, SBU) stays in
  `User.resource`.
- Protect a route with `@UseGuards(JwtAuthGuard, RolesGuard)` and `@Roles('PM')` or `@Roles('USER')`.

## Email

`MailService` sends the account email (new PM or user) and the password reset email. `MAIL_PROVIDER` picks how:

| Value | What happens |
| --- | --- |
| `console` | Default in development. Nothing is sent; one line is logged (masked recipient, subject). Refused in production. |
| `disabled` | Nothing is sent. In production you must set it yourself: with `NODE_ENV=production` and `MAIL_PROVIDER` unset the API does not start. |
| `brevo` | Sends through Brevo's HTTPS API. Needs `BREVO_API_KEY` and `MAIL_FROM` (a sender verified in Brevo); the API does not start without them. |

Set these on the API host only, never in `apps/web`. `WEB_APP_URL` builds the links in the emails.
A new user's email carries the user ID, the temporary password, the sign-in link, the team names,
position, resource, attendance mode and dates. Sending is best effort: a failure never undoes the
account, and the response's `emailSent` is `false`.

Add user (`POST /auth/accounts/trainees`): the departure date is required for every resource type except `CENTRAL_RND`. A Central R&D user may
have none; the email then shows "Not set" and the nightly job never archives that user. A Central R&D user may also come with the seven Central R&D
details (`expertise`, `billType`, `nonBilledSince`, `sbu`, `plannedStatus`, `experience`, `notes`), all optional, saved as written by
`central-rnd-details.ts` (the same code Edit user uses; see `modules/directory/README.md`).

## Upload users (PM only)

Two routes, in `user-import/` (see its README for the details and the measured times). Both are PM only; the PM, the workspace and the owner of new
users come from the token, never from the file or the rows.

| Route | What it does |
| --- | --- |
| `POST /auth/accounts/imports/preview` | Multipart, field `file` (.xlsx or .csv, at most 5 MB) and an optional field `userType`. Reads the file, matches the headings, checks every row and answers `200` with `{ columns, rows, summary }` (each row has `errors`, `warnings` and the fields that got a default), and `missing` (the active users of that type who are not in the file) when `userType` is given. Nothing is saved. |
| `POST /auth/accounts/imports` | JSON `{ rows: [...], userType?, archive? }` (at least one row; this route alone accepts up to 5 MB of JSON; a row may carry `decision: 'skip'`). Checks every row again. If any new row has an error: `400` with `{ rows: [{ rowNumber, errors }] }` and nothing is written. Otherwise all rows are saved in one transaction (new users are created like Add user, with a default for an empty position, attendance mode or onboarding date; existing users are updated, an empty cell keeps the saved value; the users in `archive` are archived with the same writes as Archive user) and the answer is `201` with `{ created, updated, skipped, archived, emailNotSent }`. Rate limit `account-provision`, shared with Add user. |

Each new user gets the Add user account email with a temporary password made by the server. The password is never returned, logged or put in an error;
a failed mail never undoes the save and is listed in `emailNotSent`. The decisions are in [ADR-0017](../../../../../docs/adr/0017-user-upload-in-two-steps.md) (two steps, all or nothing) and [ADR-0018](../../../../../docs/adr/0018-monthly-user-upload.md) (the monthly sync). The archive of a user chosen in the upload is the plain function `archiveUserInTransaction` of the directory module (`directory/user-archive-write.ts`), called with the upload's transaction client: Directory imports Identity, so Identity cannot import a Directory service.

## Password recovery

There are two ways to get back into an account. Both end with the person choosing a new password.

1. **Emailed link** (the person asks for it): `POST /auth/password/forgot` with the work email, then `POST /auth/password/reset` with the token
   from the link. The link lasts 30 minutes and works once. A reset ends every session and clears `mustChangePassword`. The answer of
   `forgot` is always the same, so it does not say whether an email is registered. If one email belongs to more than one account, no link is
   made (it is skipped on purpose: nobody can tell whose password to reset).
2. **PM reset** (a PM does it for a trainee): `POST /auth/accounts/trainees/:userId/reset-password`, PM only, any PM of the trainee's workspace.
   The server makes a random temporary password (12 or more characters, no `0 O 1 l I`) and returns it once as `{ temporaryPassword }` with
   `Cache-Control: no-store`. The PM never types it. In one transaction it replaces the credential, sets `mustChangePassword`, ends the
   trainee's sessions, spends their open reset links and notifies the
   trainee (`recordAccountNotice`, `account-notices.ts`; there is no outbox event any more, E11). The password is never logged, mailed, or stored in a notice. A PM id, an unknown id or a user of another workspace
   gets `404 Trainee not found.`; an archived or departed user gets `409`. The route has its own rate limit, `account-password-reset`
   (`AUTH_RATE_LIMIT_ACCOUNT_PASSWORD_RESET_MAX` and `..._WINDOW_SECONDS`). The web app offers it on the trainee's profile as "Reset password".
   Two resets of the same trainee never run at once (a per-trainee advisory lock): the second answers `409 A reset for this trainee is already in
   progress.` Every answer of the route, also a 401, 403 or 429 from a guard, carries `Cache-Control: no-store`. The trainee also gets an
   email notice (date only, no password, no link) unless `MAIL_PROVIDER=disabled`; the web dialog that shows the password closes only from its Done button.

Variables the emailed link needs in production (names only; set them on the API host, never in `apps/web`):

| Variable | Why |
| --- | --- |
| `MAIL_PROVIDER` | Must be set. `brevo` sends the mail. |
| `BREVO_API_KEY` | Needed by `brevo`. |
| `MAIL_FROM` | The sender, verified in Brevo. Needed by `brevo`. |
| `WEB_APP_URL` | Builds the link, which points to `/reset-password`. Must be `https` in production. |

With `MAIL_PROVIDER=disabled` nothing is sent, so the emailed link cannot reach anyone: the PM reset is the way back in.


### What the logs say (no address, token, link or password in any of them)

| Line | Meaning |
| --- | --- |
| `security_event=password_reset_requested account=<id>` | A link was made for an existing, active account. It says nothing about the mail. |
| `security_event=password_reset_mail account=<id> delivered=<true\|false> transport=<console\|disabled\|brevo>` | One line per mail attempt, after the request was answered. `delivered=true` means the provider accepted it. `false` with `transport=disabled` or `console` is expected there. |
| `security_event=password_reset_mail account=<id> delivered=false reason=exception` | `MailService.send` threw. |
| `security_event=import_account_mail account=<id> delivered=<true\|false> transport=<console\|disabled\|brevo>` or `... delivered=false reason=exception` | The same fields for the account email that the user upload sends to each new user, one line per mail, after the save was committed. Its own event name, so a reset-link line is never confused with an upload line. |
| `... kind=pm_reset_notice` (added to the same line) | The notice mail after a PM reset, not a reset link. Nothing is sent or logged when `MAIL_PROVIDER=disabled`. |
| `Email not sent (HTTP <status> code=<code>): to=<masked> subject="..."` | Brevo refused or did not answer. `code` is Brevo's short error code (for example `unauthorized`) when it sent one; the reply body and message are never logged. `request failed` means no answer (network or the 10 s timeout). |
| `Password reset skipped: ... accounts=<id>,<id>` and `Sign-in refused: ... accounts=<id>,<id>` | One email is on more than one account (only possible for data from before the `global_unique_email` migration; new accounts are refused). Fix the rows listed. |
| `security_event=refresh_grace_used account=<id> session=<id> age_ms=<n>` | A refresh presented the PREVIOUS token inside the 30-second grace window (or lost a swap to an identical request). The answer to the earlier rotation probably never reached the browser. A new pair was issued and nothing was ended. `age_ms` is the time since the last rotation. |
| `security_event=refresh_reuse_detected reason=<reason> account=<id> session=<id> session_age_seconds=<n>` | A replay: the token is neither the current nor the previous one (`reason=hash_mismatch`), or it is the previous one after the window (`reason=grace_expired`). All sessions of the account were ended. |
| `security_event=refresh_rejected reason=session_ended account=<id> session=<id>` | A refresh lost a race with a logout, a password change or a reset. Only that session is over; nothing else was ended. |
| `security_event=refresh_rejected reason=contention account=<id> session=<id>` | Three swaps in a row lost to other requests with the same token. A plain 401, nothing ended. The browser refreshes again. |
| `security_event=login_failed reason=password_changed_during_login account=<id>` | The password was reset or changed while a login was checking it; no session was created. |
| `security_event=password_reset_refused reason=account_inactive account=<id>` | An emailed link was used for an archived, departed or removed account. The link is spent, the answer is the generic invalid-token error. |

A password change also answers `409 Your password was changed meanwhile. Sign in again.` when a reset finished while it was running, and spends the
account's unused reset links. A reset link answers the generic invalid-token error for an account that cannot sign in.

### Refresh grace (a lost answer does not sign the person out)

Each session stores the hash of its current refresh token, the hash of the PREVIOUS one (`Session.previousRefreshHash`) and when the last rotation happened (`Session.refreshRotatedAt`). Hashes only.

| The presented token is | What happens |
| --- | --- |
| the current one | Rotate: the current hash becomes the previous one, a new current one is stored (compare-and-swap on both hashes). |
| the previous one, at most `REFRESH_GRACE_MS` (30 s) after the rotation | The browser never got the answer. A NEW pair is issued (only hashes are kept, so the same token cannot be sent again) by another compare-and-swap, and `refresh_grace_used` is logged. Nothing is ended. |
| the previous one after the window, or any older or unknown one | A replay: every session of the account ends, `refresh_reuse_detected`. |
| any token of a session that ended, expired, or whose account is archived or departed | The same plain 401, nothing else is touched. The grace never revives a session. |

Two identical requests at the same time (A and B both present T1): A rotates T1 to T2 (previous T1). B misses its swap, reads the session again, sees that
its token was valid when it started, and rotates T2 to T3 (previous T2). The browser keeps the cookie of whichever answer it processes last. With T3 it
refreshes normally; with T2 it is the previous token, accepted inside the window. The token is classified once, on the first read, so identical requests do
not turn each other into replays. Three or more identical requests at once never end a session either, but the browser can then hold a token two rotations
behind, which is a replay once the window has passed.

**Trade-off:** a stolen OLD token works for up to 30 seconds after its rotation without being detected (it is then simply the newest holder, and the real
owner's next refresh falls into the grace path too). A replay of anything older, or after the window, is detected as before. Logout, a password change, a
password reset and a PM reset end the sessions, and an ended session is refused before any hash is looked at, so the stored previous hash is useless after them.
The grace window is the constant `REFRESH_GRACE_MS` in `identity.service.ts`.

## Rate limits (`rate-limit.ts`, `guards/rate-limit.guard.ts`)

Counters are fixed windows kept in the database (table `AuthRateLimitBucket`, `AuthRateLimitStore` in `rate-limit.ts`). A key is one of three kinds: **per IP** (`ip`), **per IP and submitted identifier** (`ip+identifier`), or **per submitted identifier** (`identifier`, no IP in the key). The identifier is the `identifier`, `email` or `workEmail` field of the body, lower-cased and hashed; it is never logged.

| Policy | Route | Counted by | Default | Environment variables |
| --- | --- | --- | --- | --- |
| `login` | login | IP + identifier | 10 per 900 s | `AUTH_RATE_LIMIT_LOGIN_MAX`, `..._WINDOW_SECONDS` |
| `login-ip` | login | IP | 50 per 900 s | `AUTH_RATE_LIMIT_LOGIN_IP_MAX`, `..._WINDOW_SECONDS` |
| `login-account` | login | identifier | 10 per 900 s | `AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX`, `..._WINDOW_SECONDS` |
| `password-forgot` | forgot-password | IP + identifier | 5 per 3600 s | `AUTH_RATE_LIMIT_PASSWORD_FORGOT_MAX`, `..._WINDOW_SECONDS` |
| `password-forgot-ip` | forgot-password | IP | 20 per 3600 s | `AUTH_RATE_LIMIT_PASSWORD_FORGOT_IP_MAX`, `..._WINDOW_SECONDS` |
| `password-forgot-account` | forgot-password | identifier | 10 per 3600 s | `AUTH_RATE_LIMIT_PASSWORD_FORGOT_ACCOUNT_MAX`, `..._WINDOW_SECONDS` |
| `refresh` | refresh | IP | 60 per 900 s | `AUTH_RATE_LIMIT_REFRESH_MAX`, `..._WINDOW_SECONDS` |
| `password-reset` | reset with an emailed link | IP | 10 per 3600 s | `AUTH_RATE_LIMIT_PASSWORD_RESET_MAX`, `..._WINDOW_SECONDS` |
| `account-provision` | create accounts | IP | 60 per 3600 s | `AUTH_RATE_LIMIT_ACCOUNT_PROVISION_MAX`, `..._WINDOW_SECONDS` |
| `account-password-reset` | PM resets a trainee's password | IP | 30 per 3600 s | `AUTH_RATE_LIMIT_ACCOUNT_PASSWORD_RESET_MAX`, `..._WINDOW_SECONDS` |

A refused request answers `429` with `Retry-After` and logs `security_event=rate_limited policy=<name> ip=<ip>` (no identifier, no hash). A request without an identifier is not counted by the per-identifier policies, so an anonymous burst cannot fill a shared bucket.

**Why the identifier limits exist:** the IP the API sees is `request.ip`. Behind Vercel and Render that is a CDN edge address that can differ between requests, so the per-IP counters are weak per account. The per-identifier counters do not depend on the IP.

**Trade-offs:**
- A person who tries 10 wrong passwords for one account is stopped for up to 15 minutes, and anyone can do the same to a victim by sending 10 attempts for that identifier. This is a temporary throttle, not a lockout. A PM resetting a trainee's password is not affected (it has its own policy and does not use the login counters).
- One account can be addressed by two identifiers (Trainee ID and email), and each has its own bucket.
- The counters are in the database: they survive an API restart and every API instance reads and writes the same rows, so the limit is the real limit however many instances run (this settles review item R16; Redis is not needed). Each hit is ONE SQL statement (`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`), and the window is measured with the database clock. The table holds only the SHA-256 hash of the counter key, no readable IP address, email or Trainee ID, and it has no `workspaceId` on purpose (a request is counted before anybody has signed in). A job deletes the expired rows every night at 00:20 Asia/Dhaka (`RATE_LIMIT_CLEANUP_CRON`, `AuthRateLimitStore.deleteExpired`).
- Every counted request now needs the database. If it is down, the request fails like any other database call (the store does not catch the error).
- The in-memory `RateLimitStore` is still used by the MCP endpoint and the AI question requests; those limits are per process.
