import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";

const request = vi.fn();
vi.mock("@/lib/api-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api-client")>()), request: (...args: unknown[]) => request(...args) }));

import { isTokenAlreadyGone, revokeMcpToken } from "@/features/mcp/api";

describe("revokeMcpToken", () => {
  it("is done when the token was revoked", async () => {
    request.mockResolvedValueOnce({ id: "t1", status: "revoked" });
    await expect(revokeMcpToken("t1")).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledWith("/mcp-tokens/t1", { method: "DELETE" });
  });

  it("treats a 404 (already revoked and deleted) as success, with no error", async () => {
    request.mockRejectedValueOnce(new ApiError("Token not found.", 404));
    await expect(revokeMcpToken("t1")).resolves.toBeUndefined();
    expect(isTokenAlreadyGone(new ApiError("x", 404))).toBe(true);
  });

  it("still fails for any other error", async () => {
    request.mockRejectedValueOnce(new ApiError("Forbidden", 403));
    await expect(revokeMcpToken("t1")).rejects.toBeInstanceOf(ApiError);
    expect(isTokenAlreadyGone(new Error("network"))).toBe(false);
  });
});
