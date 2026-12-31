import { describe, expect, it } from "vitest";
import { MCP_KEEP_GOING_TEXT, mcpAddCommand, parseDays, statusLabel, statusTone } from "@/features/mcp/mcp-command";

describe("mcpAddCommand", () => {
  it("builds the claude mcp add command with the API URL and the bearer header", () => {
    expect(mcpAddCommand("http://localhost:4000", "bs23mcp_abc")).toBe(
      'claude mcp add --transport http bs23 http://localhost:4000/mcp --header "Authorization: Bearer bs23mcp_abc"',
    );
  });

  it("does not double the slash when the API URL ends with one", () => {
    expect(mcpAddCommand("https://api.example.com//", "t")).toContain("https://api.example.com/mcp ");
  });
});

describe("parseDays", () => {
  it.each([["1", 1], ["30", 30], [" 7 ", 7]])("accepts %j", (value, days) => expect(parseDays(value)).toBe(days));
  it.each(["", "0", "31", "-1", "1.5", "abc", "1e1"])("rejects %j", (value) => expect(parseDays(value)).toBeNull());
});

describe("status labels", () => {
  it("covers every status", () => {
    expect(Object.keys(statusLabel).sort((a, b) => a.localeCompare(b))).toEqual(["active", "expired", "revoked"]);
    expect(statusTone.active).toBe("green");
  });
});

describe("MCP_KEEP_GOING_TEXT", () => {
  it("tells the agent to call list_ai_tasks again until no task is queued", () => {
    expect(MCP_KEEP_GOING_TEXT).toBe("After saving a result, call list_ai_tasks again and keep going until no task is queued.");
  });
});
