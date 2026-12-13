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

- The API decides who is signed in (`useApiSession`). Tokens are handled only by `lib/api-client.ts`.
- **Compatibility mirror (temporary).** The mock-backed modules still read "the current user" from the mock
  store, so `api.ts` copies the signed-in account into it after every sign-in and page load (a user's
  position, attendance mode and teams come from `GET /directory/me`). The copy is read-only and is
  overwritten each time. It goes away when the last mock module is connected.
- **Still mock (`mock-api.ts`):** `homeFor` (the page a user starts on), the sync `logout` the shell calls
  (it clears the mock sign-in at once, then calls the API logout), `endSession` and the session list,
  `updateProfile`, `validatePhoto` and `setPhoto` (photo is kept in the mock store only).
- Run the API (the web app forwards `/api/...` to `API_ORIGIN`, default `http://localhost:4000`) and sign in with an API account at `http://localhost:3000`.
  The mock demo accounts no longer sign in.

## Layout

```
auth/
├── pages/             # LoginPage, ForgotPasswordPage, ResetPasswordPage, ChangePasswordPage
├── components/        # account-settings.tsx: PasswordCard, PhotoUpload (used by the profile and settings pages)
├── api.ts             # the real client (NestJS API) and the mock mirror
├── mock-api.ts        # what is still mock (see above); `git grep mock-api` shows what is left
└── index.ts           # what other features import: mock-api exports, useApiSession, PasswordCard, PhotoUpload
```

Routes: `/login`, `/forgot-password`, `/reset-password`, `/change-password` (folder `src/app/(auth)/`).

## Rules

- Pages in `src/app/...` stay thin: they import from this folder. Route folders are agreed with E01
  (shell owner).
- No business rules here (permissions, scores, XP, approvals): the API decides, the UI shows.
- Shared types come from `@bs23/contracts`; shared building blocks (buttons, tables, dialogs) from
  `@bs23/ui` (E10).
- Never put a secret in a `NEXT_PUBLIC_*` variable.
