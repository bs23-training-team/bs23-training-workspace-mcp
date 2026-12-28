# ADR-0003: MCP tokens belong to one PM, are shown once and are stored only as a hash

- **Status:** Accepted (E11)
- **Date:** Recorded 2026-12-28; decided with the MCP token feature (early pilot)
- **Related:** SRS FR-MCP-001, FR-MCP-002; stories AIQ-01 to AIQ-03

## Context

An MCP token gives an agent the same reach as its PM's workspace. A token pasted into an agent config can leak.

## Decision

- A PM creates a token (name up to 60 characters, valid 1 to 30 days, at most 5 active) and sees the full value once. It starts with `bs23mcp_` followed by 32 random bytes.
- The database keeps only a SHA-256 hash of the token and a 12-character prefix for display.
- Revoking a token deletes it; expired and revoked tokens are deleted when the PM lists tokens. Test tokens are revoked after every test.

## Alternatives considered

- **One shared workspace token:** cannot tell PMs apart and cannot be revoked for one person.
- **Store tokens encrypted:** the server would hold a way to read them; a hash is enough because the server only compares.

## Consequences

- A leaked database does not reveal usable tokens.
- A lost token is stopped by deleting it; a forgotten token cannot be shown again, so the PM creates a new one.
