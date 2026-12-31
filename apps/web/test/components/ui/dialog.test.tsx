import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { closesOnBackdropClick, closesOnEscape, dialogWidth } from "@/components/ui/dialog";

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

  it("only the one-time password dialog and the upload dialog (while it saves) opt in", () => {
    const files = execFileSync("git", ["grep", "-l", "--untracked", "persistent", "--", "src"], { encoding: "utf8" }).split("\n").filter(Boolean).sort();
    expect(files.filter((file) => !/\.test\.tsx?$/.test(file))).toEqual(["src/components/ui/dialog.tsx", "src/features/directory/components/reset-password-dialog.tsx", "src/features/directory/components/upload-users-dialog.tsx"]);
    expect(readFileSync("src/features/directory/components/reset-password-dialog.tsx", "utf8")).toMatch(/persistent=\{stage\.step === "done"\}/);
    // the upload dialog is persistent only while the rows are being saved
    expect(readFileSync("src/features/directory/components/upload-users-dialog.tsx", "utf8")).toMatch(/const saving = isSaving\(stage\);[\s\S]*persistent=\{saving\}/);
  });
});

describe("Dialog width", () => {
  it("the normal and the wide dialog keep the width they had", () => {
    expect(dialogWidth()).toBe("sm:max-w-lg");
    expect(dialogWidth(false)).toBe("sm:max-w-lg");
    expect(dialogWidth(true)).toBe("sm:max-w-3xl");
  });

  it("size=full is a new, wider choice that only the upload dialog uses", () => {
    expect(dialogWidth(false, "full")).toBe("sm:max-w-[min(96vw,90rem)]");
    expect(dialogWidth(true, "full")).toBe("sm:max-w-[min(96vw,90rem)]");
    const users = execFileSync("git", ["grep", "-l", "--untracked", "-E", 'size=\\{[^}]*"full"', "--", "src"], { encoding: "utf8" }).split("\n").filter(Boolean).filter((f) => !/\.test\.tsx?$/.test(f));
    expect(users).toEqual(["src/features/directory/components/upload-users-dialog.tsx"]);
  });
});
