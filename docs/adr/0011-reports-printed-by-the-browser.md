# ADR-0011: Reports are printed by the browser; the server makes no PDF

- **Status:** Accepted (E11)
- **Date:** 2026-12-26 (PR #69)
- **Related:** SRS FR-RPT-005 to FR-RPT-007; stories RPT-04 to RPT-07

## Context

The schema had a record for generated report PDFs, but no code made one, and a server-side PDF needs a headless browser or a heavy library.

## Decision

- A PM or trainee prints a report version with the browser's print dialog (Save as PDF).
- Trainees can read their own published versions; publishing sends a "Report published" notice.
- The server-side PDF record was removed.

## Alternatives considered

- **Server PDF with a headless browser:** heavy for a free instance.
- **A PDF library:** another dependency and a second layout to keep in step with the screen.

## Consequences

- No PDF files to store or clean up.
- The printed look depends on the browser; a server PDF can be added later if Brain Station 23 asks for one.
