# ADR-0015: Production dependencies must use an allowed license

- **Status:** Accepted (E11)
- **Date:** 2026-12-26 (PR #67)
- **Related:** Required CI check "License check" (`scripts/check-licenses.mjs`)

## Context

The repository is public and its own license is not chosen yet. A copyleft dependency could limit how the code may be used.

## Decision

- CI compares the license of every production dependency with an allowlist (permissive licenses, Zlib included). An expression such as `(MIT AND Zlib)` passes only when every part is allowed; anything unreadable fails.
- `sharp` (LGPL) was removed; Next.js image optimisation is off (`images.unoptimized`), and the app uses plain `<img>` tags.

## Alternatives considered

- **Check licenses by hand:** easy to miss on an update.

## Consequences

- A new dependency with another license fails CI until it is added to the list on purpose.
- The repository itself still has no LICENSE file; choosing one is an open item.

## Update (2026-12-31)

The Context ("its own license is not chosen yet") and the last Consequence ("still has no LICENSE file") were true when this was recorded. They are not true any more: PR #81 added a `LICENSE` file at the root of the repository, which says that the software and its documentation are the property of Brain Station 23 PLC and all rights are reserved. The decision (production dependencies must use an allowed license) is unchanged.
