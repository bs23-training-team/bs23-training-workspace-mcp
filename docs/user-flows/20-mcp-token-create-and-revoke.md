# MCP token: create, copy, connect, revoke

**User story:** As a PM, I want to create a personal access token for my Claude agent and revoke it when I no longer need it, so that my agent can pick up AI tasks without sharing my password and I stay in control of who can act as me.

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/settings (McpTokensCard)
    participant A as API /mcp-tokens (JwtAuthGuard, RolesGuard Roles PM)
    participant S as McpTokensService
    participant D as DB (McpToken)
    participant C as Claude agent (MCP client)

    PM->>W: Open Settings, AI agent (MCP)
    W->>A: GET /mcp-tokens
    alt No valid session
        A-->>W: 401 (the web client renews the cookies once, then asks again)
    else Signed in as a trainee
        A-->>W: 403 (Roles PM)
    else PM
        S->>D: Delete this PM's expired or already revoked rows (purge)
        S->>D: Read this PM's tokens, newest first
        A-->>W: List with name, prefix, created, expires, last used, status
    end

    PM->>W: Type a name, pick how many days, press Create
    W->>A: POST /mcp-tokens (name, expiresInDays), answer has Cache-Control no-store
    alt Name or days not valid
        A-->>W: 400 validation message
    else PM already has 5 active tokens
        A-->>W: 409 "You already have 5 active tokens. Revoke one first."
    else OK
        S->>D: Transaction: per-PM advisory lock, purge, count active, insert (only the hash and a display prefix are stored)
        A-->>W: 201 summary plus the raw token (shown this one time)
        W-->>PM: Show token once, Copy button, connect command with the API address
    end

    PM->>C: Run the connect command (claude mcp add --transport http ... --header Authorization Bearer token)
    Note over C: From here on the agent loop applies, see 21-agent-loop-lease-and-silent-task.md

    PM->>W: Revoke a token
    W->>A: DELETE /mcp-tokens/:id
    alt Not this PM's token, unknown id, or already revoked
        A-->>W: 404 "Token not found."
    else OK
        S->>D: Delete the row (task events keep the token id as plain text)
        A-->>W: The token as it was, status revoked
    end
    C->>A: Next MCP call with that token
    A-->>C: 401 "A valid MCP token is required."
```

## What the PM sees on the card

```mermaid
flowchart TD
    L[List of tokens] --> S{status}
    S -->|active| AC[Shows name, prefix, last used, expiry, Revoke button]
    S -->|expired| EX[Not usable; removed from the list the next time the PM lists or creates tokens]
    S -->|revoked| RV[Deleted at revoke time; old rows marked revoked are purged on the next list]
    AC --> R[Revoke] --> DEL[DELETE /mcp-tokens/id]
    N[Create] --> LIM{5 active already?}
    LIM -->|yes| E409[409 Revoke one first]
    LIM -->|no| OK[Token shown once]
```

## Rules taken from the code

- Token prefix is `bs23mcp_`; only a hash is stored, so the raw token can never be shown again.
- At most 5 active tokens per PM. Default and maximum lifetime is 30 days (`expiresInDays`).
- `lastUsedAt` is written at most once a minute, when the agent calls `/mcp`.
- A token stops working when it expires, is revoked, or when the PM is no longer in the token's workspace (`McpTokensService.authenticate`).

## Source

- Web: `apps/web/src/features/mcp/components/mcp-tokens-card.tsx` (token shown once, Copy, connect command built from `PUBLIC_API_URL`), `apps/web/src/features/shell/pages/SettingsPage.tsx` (hosts the card)
- API: `apps/api/src/modules/mcp-tokens/mcp-tokens.controller.ts` (`POST /mcp-tokens`, `GET /mcp-tokens`, `DELETE /mcp-tokens/:id`), `mcp-tokens.service.ts` (`create`, `list`, `revoke`, `authenticate`, `purgeUnusable`), `mcp-token.ts` (token format, hash, validation)
- Contracts: `packages/contracts` (`MCP_TOKEN_LIMITS`, `McpTokenSummary`, `CreateMcpTokenResponse`)
- Agent help text that points here: `apps/web/src/features/ai-tasks/task-state.ts`
