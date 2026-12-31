# ADR-0013: A module is mastered when its last lesson is completed

- **Status:** Accepted (E11)
- **Date:** 2026-12-26 (PR #67)
- **Related:** SRS FR-LRN-004 to FR-LRN-006; stories LRN-05 to LRN-07

## Context

Module mastery needed a manual verification step that nobody performed.

## Decision

- When a trainee completes every lesson of a module, in any order, the module becomes MASTERED in the same transaction (with a `TOPIC_MASTERED` event).
- After commit the module XP is recorded once ([ADR-0012](0012-xp-rules.md)).
- If a PM reverses the module XP, the XP goes back but the module stays MASTERED and is never paid again.

## Alternatives considered

- **A PM verifies each module:** slow and was never used.
- **A quiz per module:** more AI tasks and more for the trainee to do.

## Consequences

- Progress shows at once.
- Mastery means "finished", not "tested"; the course final is the test.
