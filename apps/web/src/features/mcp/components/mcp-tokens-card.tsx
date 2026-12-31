"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { MCP_TOKEN_LIMITS, type CreateMcpTokenResponse, type McpTokenSummary } from "@bs23/contracts";
import { PUBLIC_API_URL } from "@/lib/api-client";
import { formatDateTime } from "@/lib/utils";
import { Alert, Badge, Button, Card, Field, Input, Table, Td } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { createMcpToken, errorText, listMcpTokens, revokeMcpToken } from "../api";
import { MCP_KEEP_GOING_TEXT, mcpAddCommand, parseDays, statusLabel, statusTone } from "../mcp-command";

/**
 * Settings > AI agent (MCP) of a PM: create a personal token for the Claude agent, see it once, list and revoke tokens.
 * The plaintext lives only in this component's state until the PM closes the notice; it is never stored.
 */
export function McpTokensCard() {
  const toast = useToast();
  const [tokens, setTokens] = useState<McpTokenSummary[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [name, setName] = useState("");
  const [days, setDays] = useState(String(MCP_TOKEN_LIMITS.defaultExpiresInDays));
  const [formError, setFormError] = useState("");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreateMcpTokenResponse | null>(null);
  const [toRevoke, setToRevoke] = useState<McpTokenSummary | null>(null);
  const [revoking, setRevoking] = useState(false);

  const load = useCallback(async () => {
    try {
      setTokens(await listMcpTokens());
      setLoadError("");
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    const expiresInDays = parseDays(days, MCP_TOKEN_LIMITS.maxExpiresInDays);
    if (!trimmed || trimmed.length > MCP_TOKEN_LIMITS.nameMaxLength) {
      setFormError(`Give the token a name of 1 to ${MCP_TOKEN_LIMITS.nameMaxLength} characters.`);
      return;
    }
    if (expiresInDays === null) {
      setFormError(`Days must be a whole number from 1 to ${MCP_TOKEN_LIMITS.maxExpiresInDays}.`);
      return;
    }
    setFormError("");
    setCreating(true);
    try {
      setCreated(await createMcpToken({ name: trimmed, expiresInDays }));
      setName("");
      await load();
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setCreating(false);
    }
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${what} copied.`);
    } catch {
      toast("Could not copy. Select the text and copy it by hand.", "error");
    }
  }

  async function confirmRevoke() {
    if (!toRevoke) return;
    setRevoking(true);
    try {
      await revokeMcpToken(toRevoke.id);
      toast(`Token "${toRevoke.name}" revoked.`);
      setToRevoke(null);
      await load();
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setRevoking(false);
    }
  }

  const command = created ? mcpAddCommand(PUBLIC_API_URL, created.token) : "";

  return (
    <div className="space-y-6">
      <Card
        title="Connect a Claude agent"
        description={`A token lets Claude Code work on AI tasks in your workspace. You can have up to ${MCP_TOKEN_LIMITS.maxActivePerPm} active tokens; each lasts at most ${MCP_TOKEN_LIMITS.maxExpiresInDays} days. Tell your agent: ${MCP_KEEP_GOING_TEXT}`}
      >
        <form className="grid gap-4 sm:grid-cols-[2fr_1fr_auto] sm:items-end" onSubmit={(event) => void create(event)} noValidate>
          <Field label="Name" htmlFor="mcp-token-name" hint="For example: my laptop">
            <Input id="mcp-token-name" value={name} maxLength={MCP_TOKEN_LIMITS.nameMaxLength} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Valid for (days)" htmlFor="mcp-token-days">
            <Input id="mcp-token-days" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
          <Button type="submit" loading={creating}>Create token</Button>
        </form>
        {formError && <p role="alert" className="mt-3 text-sm text-red-700">{formError}</p>}
      </Card>

      {created && (
        <Alert tone="amber" title="Copy your token now">
          <p className="text-sm">This token will not be shown again. Anyone who has it can work as you in the AI task list. Keep it out of chat, screenshots and Git.</p>
          <div className="mt-3 space-y-3">
            <div>
              <p className="text-xs font-medium">Token ({created.name})</p>
              <div className="mt-1 flex items-start gap-2">
                <code className="min-w-0 flex-1 break-all rounded bg-white/70 px-2 py-1.5 text-xs">{created.token}</code>
                <Button variant="secondary" size="sm" onClick={() => void copy(created.token, "Token")}><Copy className="mr-1 h-3.5 w-3.5" aria-hidden />Copy</Button>
              </div>
            </div>
            <div>
              <p className="text-xs font-medium">Command for your terminal</p>
              <div className="mt-1 flex items-start gap-2">
                <code className="min-w-0 flex-1 break-all rounded bg-white/70 px-2 py-1.5 text-xs">{command}</code>
                <Button variant="secondary" size="sm" onClick={() => void copy(command, "Command")}><Copy className="mr-1 h-3.5 w-3.5" aria-hidden />Copy</Button>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setCreated(null)}>I have saved it</Button>
          </div>
        </Alert>
      )}

      <Card title="Your tokens">
        {loadError ? (
          <div className="space-y-3 py-2">
            <p role="alert" className="text-sm text-red-700">{loadError}</p>
            <Button variant="secondary" onClick={() => void load()}>Try again</Button>
          </div>
        ) : !tokens ? (
          <p className="py-4 text-sm text-muted">Loading your tokens…</p>
        ) : tokens.length === 0 ? (
          <p className="py-4 text-sm text-muted">You have no tokens yet.</p>
        ) : (
          <Table head={["Name", "Token", "Created", "Expires", "Last used", "Status", ""]}>
            {tokens.map((token) => (
              <tr key={token.id}>
                <Td>{token.name}</Td>
                <Td><code className="text-xs">{token.tokenPrefix}…</code></Td>
                <Td>{formatDateTime(token.createdAt)}</Td>
                <Td>{formatDateTime(token.expiresAt)}</Td>
                <Td>{token.lastUsedAt ? formatDateTime(token.lastUsedAt) : "Never"}</Td>
                <Td><Badge tone={statusTone[token.status]}>{statusLabel[token.status]}</Badge></Td>
                <Td>
                  {token.status === "active" && (
                    <Button variant="secondary" size="sm" onClick={() => setToRevoke(token)}>Revoke</Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Dialog
        open={toRevoke !== null}
        title="Revoke this token?"
        onClose={() => (revoking ? undefined : setToRevoke(null))}
        footer={
          <>
            <Button variant="secondary" onClick={() => setToRevoke(null)} disabled={revoking}>Keep it</Button>
            <Button variant="danger" onClick={() => void confirmRevoke()} loading={revoking}>Revoke token</Button>
          </>
        }
      >
        <p className="text-sm">
          The agent that uses <strong>{toRevoke?.name}</strong> ({toRevoke?.tokenPrefix}…) will stop working straight away. This cannot be undone.
        </p>
      </Dialog>
    </div>
  );
}
