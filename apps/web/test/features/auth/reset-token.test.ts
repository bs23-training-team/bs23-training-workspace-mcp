import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const request = vi.fn();
vi.mock("@/lib/api-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api-client")>()), request: (...args: unknown[]) => request(...args) }));

import { resetPassword } from "@/features/auth/api";
import { rememberResetToken, withoutResetToken } from "@/features/auth/reset-token";
import nextConfig from "../../../next.config";

describe("the reset token in the address", () => {
  it("removes only the token from the address, keeping path, other parameters and hash", () => {
    expect(withoutResetToken("https://app.example/reset-password?token=abc123")).toBe("/reset-password");
    expect(withoutResetToken("/reset-password?token=abc123&lang=en#top")).toBe("/reset-password?lang=en#top");
    expect(withoutResetToken("/reset-password")).toBe("/reset-password");
  });

  it("keeps the token once read, even after the address no longer has it", () => {
    let held = rememberResetToken("", "abc123");
    expect(held).toBe("abc123");
    held = rememberResetToken(held, ""); // the address was cleaned
    expect(held).toBe("abc123");
    expect(rememberResetToken("old", "new")).toBe("new");
  });

  it("the reset call still sends the held token", async () => {
    request.mockResolvedValueOnce({});
    const held = rememberResetToken(rememberResetToken("", "abc123"), "");
    await resetPassword(held, "N3w-password!", "N3w-password!");
    expect(request).toHaveBeenCalledWith("/auth/password/reset", {
      method: "POST",
      auth: false,
      body: { token: "abc123", newPassword: "N3w-password!", confirmPassword: "N3w-password!" },
    });
  });

  it("the page holds the token in state and cleans the address with history.replaceState", () => {
    const page = readFileSync("src/features/auth/pages/ResetPasswordPage.tsx", "utf8");
    expect(page).toContain("useState(fromAddress)");
    expect(page).toContain("window.history.replaceState(window.history.state, \"\", withoutResetToken(window.location.href))");
    expect(page).toContain("resetPassword(token, pw, confirm)");
  });
});

describe("Referrer-Policy", () => {
  it("is no-referrer for /reset-password, listed after the site-wide rule so it wins, and unchanged elsewhere", async () => {
    const rules = await nextConfig.headers!();
    const policyOf = (source: string) => rules.find((rule) => rule.source === source)?.headers.find((header) => header.key === "Referrer-Policy")?.value;
    expect(policyOf("/:path*")).toBe("strict-origin-when-cross-origin");
    expect(policyOf("/reset-password")).toBe("no-referrer");
    expect(rules.findIndex((rule) => rule.source === "/reset-password")).toBeGreaterThan(rules.findIndex((rule) => rule.source === "/:path*"));
  });
});
