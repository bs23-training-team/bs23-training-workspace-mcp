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

Variables the emailed link needs in production (names only; set them on the API host, never in `apps/web`):

| Variable | Why |
| --- | --- |
| `MAIL_PROVIDER` | Must be set. `brevo` sends the mail. |
| `BREVO_API_KEY` | Needed by `brevo`. |
| `MAIL_FROM` | The sender, verified in Brevo. Needed by `brevo`. |
| `WEB_APP_URL` | Builds the link, which points to `/reset-password`. Must be `https` in production. |

With `MAIL_PROVIDER=disabled` nothing is sent, so the emailed link cannot reach anyone: the PM reset is the way back in.

