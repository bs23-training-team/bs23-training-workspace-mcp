"use client";

// API client of the MCP tokens (Settings > AI agent (MCP)). Every call goes through the shared client.
// The plaintext token is only in the answer to createMcpToken; keep it in component state, never in storage.

import type { CreateMcpTokenRequest, CreateMcpTokenResponse, McpTokenSummary } from "@bs23/contracts";
import { ApiError, request } from "@/lib/api-client";

export function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : "Something went wrong. Try again.";
}

export function listMcpTokens(): Promise<McpTokenSummary[]> {
  return request<McpTokenSummary[]>("/mcp-tokens");
}

export function createMcpToken(body: CreateMcpTokenRequest): Promise<CreateMcpTokenResponse> {
  return request<CreateMcpTokenResponse>("/mcp-tokens", { method: "POST", body });
}

/** A revoked token is deleted. The same token revoked again (a second tab, a double click) answers 404: that is the same result. */
export function isTokenAlreadyGone(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export async function revokeMcpToken(id: string): Promise<void> {
  try {
    await request<McpTokenSummary>(`/mcp-tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch (error) {
    if (!isTokenAlreadyGone(error)) throw error;
  }
}
