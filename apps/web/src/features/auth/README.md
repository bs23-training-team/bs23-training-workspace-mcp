# Web feature: `auth`

**Owner:** E01

Login, password/recovery screens, first-login redirect to the expertise survey.

## Connected to the API

Sign-in, sign-out, the session check and the three password flows call the API (`api.ts`):

| Call | Route |
|---|---|
| `login` | `POST /auth/login` (a PM signs in with the email, a user with the user ID) |
| `logout` | `POST /auth/logout` |
| `useApiSession`, `restoreSession` | `GET /auth/me` (and `GET /directory/me` for a user's own profile) |
| `requestPasswordReset` | `POST /auth/password/forgot` |
| `resetPassword` | `POST /auth/password/reset` |
| `changePassword` | `POST /auth/password/change` (also finishes the forced first-login change) |

- The forgot-password page tells the person to ask their PM when no email arrives. A PM sets a temporary password from the trainee's profile (directory feature, `reset-password-dialog.tsx`).
- The API decides who is signed in (`useApiSession`). Tokens are handled only by `lib/api-client.ts`.
- The signed-in account (`useSessionUser`) is the one `POST /auth/login` and `GET /auth/me` return. It is kept in
  memory only: nothing about it is written to the browser's storage. `homeFor` (the page an account starts on)
  and `logout` are in `api.ts` too. Profile and photo are saved by the directory feature (`/directory/me`, `/directory/pm-me`).
- Run the API (the web app forwards `/api/...` to `API_ORIGIN`, default `http://localhost:4000`) and sign in with an API account at `http://localhost:3000`.
  Use the accounts of the API seed.

## Layout

```
auth/
├── pages/             # LoginPage, ForgotPasswordPage, ResetPasswordPage, ChangePasswordPage
├── components/        # account-settings.tsx: PasswordCard, PhotoUpload (used by the profile and settings pages)
├── api.ts             # the real client (NestJS API), the session and the signed-in account
└── index.ts           # what other features import: homeFor, logout, useApiSession, useSessionUser, PasswordCard
```

Routes: `/login`, `/forgot-password`, `/reset-password`, `/change-password` (folder `src/app/(auth)/`). The footer of that layout links to the public `/privacy` page (feature `privacy`).

## Rules

- Pages in `src/app/...` stay thin: they import from this folder. Route folders are agreed with E01
  (shell owner).
- No business rules here (permissions, scores, XP, approvals): the API decides, the UI shows.
- Shared types come from `@bs23/contracts`; shared building blocks (buttons, tables, dialogs) from
  `src/components/ui` (E10).
- Never put a secret in a `NEXT_PUBLIC_*` variable.
