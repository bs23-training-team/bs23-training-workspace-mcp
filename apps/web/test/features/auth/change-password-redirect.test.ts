import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changePasswordRedirect } from "@/features/auth/change-password-redirect";

const trainee = { role: "TRAINEE" as const, mustChangePassword: true };
const pm = { role: "PM" as const, mustChangePassword: true };

describe("changePasswordRedirect", () => {
  it("signed in and must change: stays on the page", () => {
    expect(changePasswordRedirect("signed-in", trainee)).toBeNull();
    expect(changePasswordRedirect("signed-in", pm)).toBeNull();
  });

  it("signed in and done: goes to the role's home, never back to /change-password", () => {
    expect(changePasswordRedirect("signed-in", { ...trainee, mustChangePassword: false })).toBe("/trainee/dashboard");
    expect(changePasswordRedirect("signed-in", { ...pm, mustChangePassword: false })).toBe("/pm/dashboard");
    for (const role of ["PM", "TRAINEE"] as const) {
      expect(changePasswordRedirect("signed-in", { role, mustChangePassword: false })).not.toBe("/change-password");
    }
  });

  it("signed out, or signed in without an account: goes to sign in", () => {
    expect(changePasswordRedirect("signed-out", null)).toBe("/login");
    expect(changePasswordRedirect("signed-out", trainee)).toBe("/login");
    expect(changePasswordRedirect("signed-in", null)).toBe("/login");
  });

  it("checking or unavailable: waits, and never signs anybody out", () => {
    expect(changePasswordRedirect("checking", null)).toBeNull();
    expect(changePasswordRedirect("unavailable", null)).toBeNull();
    expect(changePasswordRedirect("unavailable", trainee)).toBeNull();
    expect(changePasswordRedirect("checking", { ...trainee, mustChangePassword: false })).toBeNull();
  });

  it("the page uses it and does not navigate from the submit handler", () => {
    const source = readFileSync("src/features/auth/pages/ChangePasswordPage.tsx", "utf8");
    expect(source).toContain("changePasswordRedirect(session, user)");
    const handler = source.slice(source.indexOf("const submit"), source.indexOf("return (\n    <div>"));
    expect(handler).not.toMatch(/router\.(replace|push)/);
  });
});
