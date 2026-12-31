# Web feature: `privacy`

A public page, `/privacy` (`src/app/privacy/page.tsx`). Nobody has to sign in to read it: it makes no API call and needs no session or provider.

- The text is plain English and comes only from the database schema and the API code: what is kept, who can see it, what AI tasks hand to a PM's connected assistant, the error reports the server can send to Sentry (no personal data), how long records are kept and what archiving does, and who to ask (the PMs of the workspace).
- It starts with the marker "Draft. Pending review by Brain Station 23 before real use." Remove the marker only after Brain Station 23 has reviewed the wording.
- The sign-in pages link to it from the footer of `src/app/(auth)/layout.tsx`.
- When a change adds personal data (a new column or table about a person) or a new place that data goes to, update the page in the same pull request.
- `privacy.test.tsx` renders the page with no provider and checks the marker, the sections and the footer link.
