import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { closesOnBackdropClick, closesOnEscape } from "./dialog";

describe("Dialog dismissal", () => {
  it("a normal dialog closes on Escape and on a click outside, as before", () => {
    expect(closesOnEscape("Escape")).toBe(true);
    expect(closesOnEscape("Escape", false)).toBe(true);
    expect(closesOnBackdropClick()).toBe(true);
    expect(closesOnBackdropClick(false)).toBe(true);
    expect(closesOnEscape("Enter")).toBe(false);
  });

  it("a persistent dialog ignores Escape and a click outside", () => {
    expect(closesOnEscape("Escape", true)).toBe(false);
    expect(closesOnBackdropClick(true)).toBe(false);
  });

  it("only the one-time password dialog opts in, and only while the password is shown", () => {
    const files = execFileSync("git", ["grep", "-l", "persistent", "--", "src"], { encoding: "utf8" }).split("\n").filter(Boolean).sort();
    expect(files.filter((file) => !file.endsWith(".test.tsx"))).toEqual(["src/components/ui/dialog.tsx", "src/features/directory/components/reset-password-dialog.tsx"]);
    expect(readFileSync("src/features/directory/components/reset-password-dialog.tsx", "utf8")).toMatch(/persistent=\{stage\.step === "done"\}/);
  });
});
