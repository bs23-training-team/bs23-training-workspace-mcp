# ADR-0016: Account mail goes through Brevo; everything else is an in-app notice

- **Status:** Accepted (E11)
- **Date:** Recorded 2026-12-28; E11 confirmed the deployed setting on 2026-12-26
- **Related:** SRS FR-AUTH-007, FR-AUTH-009, IF-005; stories AUTH-05, AUTH-10

## Context

People need their credentials and reset links by email. Other events are fine as in-app notices.

## Decision

- Email is sent only for account messages: new account credentials, password reset links and the PM reset notice.
- The provider comes from `MAIL_PROVIDER`: `brevo` sends, `console` prints (the non-production default) and `disabled` drops. The deployed API uses `brevo` with `BREVO_API_KEY`, `MAIL_FROM` and `WEB_APP_URL` set on Render.
- Every other event is an in-app notice only.

## Alternatives considered

- **Mail off in deployed environments:** the rule the README stated before; reset links and credentials would then reach nobody by email.
- **Email for every notice:** more mail to deliver and an outbox to run ([ADR-0010](0010-no-outbox.md)).

## Consequences

- The Brevo key used today is shared with the main project; replacing it with a key of its own is an open item.
- Microsoft 365 quarantines some of these mails; a request to the IT admin is open.
