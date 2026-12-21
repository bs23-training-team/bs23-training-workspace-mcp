# API module: `identity`

**Owner:** E01 · **Requirements:** SRS AUTH-01–03, ACCOUNT-01 · PRD US01, US02, US34

Login, PM signup, sessions, sign-out, password/recovery, current user (`/me`), account and photo.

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
- Talk to another module only through its exported service or an outbox event, never by writing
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

## Password recovery

There are two ways to get back into an account. Both end with the person choosing a new password.

1. **Emailed link** (the person asks for it): `POST /auth/password/forgot` with the work email, then `POST /auth/password/reset` with the token
   from the link. The link lasts 30 minutes and works once. A reset ends every session and clears `mustChangePassword`. The answer of
   `forgot` is always the same, so it does not say whether an email is registered. If one email belongs to more than one account, no link is
   made (it is skipped on purpose: nobody can tell whose password to reset).
2. **PM reset** (a PM does it for a trainee): `POST /auth/accounts/trainees/:userId/reset-password`, PM only, any PM of the trainee's workspace.
   The server makes a random temporary password (12 or more characters, no `0 O 1 l I`) and returns it once as `{ temporaryPassword }` with
   `Cache-Control: no-store`. The PM never types it. In one transaction it replaces the credential, sets `mustChangePassword`, ends the
   trainee's sessions, spends their open reset links, writes the event `auth.password_reset_by_pm` (PM id and user id only) and notifies the
   trainee. The password is never logged, mailed, or stored in an event or a notice. A PM id, an unknown id or a user of another workspace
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
| `... kind=pm_reset_notice` (added to the same line) | The notice mail after a PM reset, not a reset link. Nothing is sent or logged when `MAIL_PROVIDER=disabled`. |
| `Email not sent (HTTP <status> code=<code>): to=<masked> subject="..."` | Brevo refused or did not answer. `code` is Brevo's short error code (for example `unauthorized`) when it sent one; the reply body and message are never logged. `request failed` means no answer (network or the 10 s timeout). |
| `Password reset skipped: ... accounts=<id>,<id>` and `Sign-in refused: ... accounts=<id>,<id>` | One email is on more than one account (only possible for data from before the `global_unique_email` migration; new accounts are refused). Fix the rows listed. |
| `security_event=refresh_reuse_detected reason=hash_mismatch account=<id> session=<id> session_age_seconds=<n>` | An old refresh token was used again on a session that is still active. All sessions of the account were ended. |
| `security_event=refresh_rejected reason=session_ended account=<id> session=<id>` | A refresh lost a race with a logout, a password change or a reset. Only that session is over; nothing else was ended. |
| `security_event=login_failed reason=password_changed_during_login account=<id>` | The password was reset or changed while a login was checking it; no session was created. |
| `security_event=password_reset_refused reason=account_inactive account=<id>` | An emailed link was used for an archived, departed or removed account. The link is spent, the answer is the generic invalid-token error. |

A password change also answers `409 Your password was changed meanwhile. Sign in again.` when a reset finished while it was running, and spends the
account's unused reset links. A reset link answers the generic invalid-token error for an account that cannot sign in.
