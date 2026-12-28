# ADR-0012: XP rules: what is paid at once and what waits for a PM

- **Status:** Accepted (E11)
- **Date:** 2026-12-26 (PR #67 and PR #69)
- **Related:** SRS FR-GRW-001 to FR-GRW-014, FR-LRN-005, FR-FIN-005, FR-SPR-004; stories XP-01 to XP-17

## Context

The XP rules table had fields that changed nothing, and module and course-final XP were not paid at all.

## Decision

- **Paid at once (AWARDED):** on-time sprint (20, before the 10:00 cutoff), verified module (10), course final with a score of 70 or more (40), streak milestone (25 at every 5 working days).
- **Waits for a PM (PENDING):** kudos XP, and module XP that would take a learner over the daily module cap (30, the whole event waits, never split).
- A PM decides with Award, Hold, Reject or Reverse, always with a reason. Only Award of a PENDING or HELD event multiplies by the review multiplier (1 by default), rounded half up and at least 1.
- Every Monday each PM gets one "Engagement drop" notice per trainee whose AWARDED XP fell by 30% or more against the week before (when that week was above 0).
- A milestone is paid once per streak and length; a recompute pays milestones reached in the last 7 days. XP for work done before 26 December 2026 was not backfilled.
- All numbers are defaults a PM can change in the XP rules.

## Alternatives considered

- **Every XP waits for a PM:** fair, but a PM would review hundreds of small events.
- **No caps:** simple, but one day of fast clicking could pay too much.

## Consequences

- Only AWARDED XP counts toward level and rank.
- A reversed milestone is never paid again, because its key stays.
