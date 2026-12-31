# Architecture decision records

Each file records one decision: the problem, what was decided, what else was considered and what follows from it. A decision is changed by a new ADR that replaces the old one (the old one gets the status "Replaced by ADR-NNNN"), not by rewriting history.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-ai-work-through-mcp.md) | AI work is done by each PM's own MCP client, and the server holds no LLM key | Accepted |
| [0002](0002-stateless-mcp-endpoint-with-leased-tasks.md) | A stateless MCP endpoint hands out tasks with a 30-minute lease and 3 attempts | Accepted |
| [0003](0003-per-pm-mcp-tokens.md) | MCP tokens belong to one PM, are shown once and are stored only as a hash | Accepted |
| [0004](0004-identity-from-the-session-only.md) | The caller is known only from the signed-in session | Accepted |
| [0005](0005-modular-monolith.md) | One NestJS API split into modules that own their tables | Accepted |
| [0006](0006-hosting-on-free-plans.md) | The pilot runs on Render, Vercel and Neon free plans | Accepted |
| [0007](0007-database-change-rules.md) | Database changes are additive, one migration per PR, with a snapshot before merge | Accepted |
| [0008](0008-background-jobs-inside-the-api.md) | Background jobs run inside the API process | Accepted |
| [0009](0009-sign-in-rate-limits-in-the-database.md) | Sign-in rate-limit counters live in the database; there is no account lockout | Accepted |
| [0010](0010-no-outbox.md) | No outbox; notices are written in the same transaction as the event | Accepted |
| [0011](0011-reports-printed-by-the-browser.md) | Reports are printed by the browser; the server makes no PDF | Accepted |
| [0012](0012-xp-rules.md) | XP rules: what is paid at once and what waits for a PM | Accepted |
| [0013](0013-module-mastery-on-the-last-lesson.md) | A module is mastered when its last lesson is completed | Accepted |
| [0014](0014-remove-unused-features.md) | Unused features and code are removed, and knip blocks new dead code | Accepted |
| [0015](0015-dependency-license-allowlist.md) | Production dependencies must use an allowed license | Accepted |
| [0016](0016-account-mail-through-brevo.md) | Account mail goes through Brevo; everything else is an in-app notice | Accepted |
| [0017](0017-user-upload-in-two-steps.md) | A user upload is checked first and saved second, all or nothing | Accepted |
| [0018](0018-monthly-user-upload.md) | The user upload is a monthly sync of one user type: defaults and warnings instead of required cells, and the missing users are kept or archived | Accepted |
| [0019](0019-error-reports-with-sentry.md) | Unexpected API errors are reported to Sentry, with an allow-list of fields and no personal data | Accepted |

## Adding an ADR

1. Copy the layout of an existing file into `NNNN-short-title.md` with the next number.
2. Fill in Status, Date, Related, Context, Decision, Alternatives considered and Consequences.
3. Add a row to the table above in the same PR as the change it describes.
