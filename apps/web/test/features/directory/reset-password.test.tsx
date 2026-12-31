import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "@/lib/api-client";
import { fail, ok } from "@/lib/result";

const request = vi.fn();
vi.mock("@/lib/api-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api-client")>()), request: (...args: unknown[]) => request(...args) }));

import { resetTraineePassword } from "@/features/directory/api";
import { ResetPasswordBody } from "@/features/directory/components/reset-password-dialog";
import { answeredStage, closedStage, copiedStage, SHOWN_ONCE_TEXT, startStage, workingStage } from "@/features/directory/reset-password-state";

const SECRET = "Tq7kXm4bNw9pRz";

describe("resetTraineePassword (the call)", () => {
  it("posts to the PM-only route with no body and keeps only the temporary password of the answer", async () => {
    request.mockResolvedValueOnce({ temporaryPassword: SECRET, extra: "ignored" });
    await expect(resetTraineePassword("BS23001")).resolves.toEqual({ ok: true, data: { temporaryPassword: SECRET } });
    expect(request).toHaveBeenCalledWith("/auth/accounts/trainees/BS23001/reset-password", { method: "POST" });
  });

  it("encodes the id and gives the API's own message for an archived user or a network failure", async () => {
    request.mockRejectedValueOnce(new ApiError("This account is inactive. Activate it before you reset its password.", 409));
    expect(await resetTraineePassword("BS 1/2")).toEqual({ ok: false, error: "This account is inactive. Activate it before you reset its password." });
    expect(request).toHaveBeenLastCalledWith("/auth/accounts/trainees/BS%201%2F2/reset-password", { method: "POST" });
    request.mockRejectedValueOnce(new ApiError("Cannot reach the server. Is the API running?", 0));
    expect(await resetTraineePassword("BS23001")).toEqual({ ok: false, error: "Cannot reach the server. Is the API running?" });
  });
});

describe("the steps of the reset", () => {
  it("starts on the confirm step with no password", () => {
    expect(startStage()).toEqual({ step: "confirm", error: "" });
    expect(JSON.stringify(startStage())).not.toContain(SECRET);
  });

  it("an answer with the password goes to the one-time step; a failure goes back to confirm with the message", () => {
    expect(answeredStage(ok({ temporaryPassword: SECRET }))).toEqual({ step: "done", temporaryPassword: SECRET, copied: false, copyFailed: false });
    expect(answeredStage(fail("This account is inactive. Activate it before you reset its password."))).toEqual({
      step: "confirm",
      error: "This account is inactive. Activate it before you reset its password.",
    });
    expect(answeredStage(ok({ temporaryPassword: "" }))).toMatchObject({ step: "confirm" });
  });

  it("remembers whether the copy worked, only in the one-time step", () => {
    const done = answeredStage(ok({ temporaryPassword: SECRET }));
    expect(copiedStage(done, true)).toMatchObject({ copied: true, copyFailed: false });
    expect(copiedStage(done, false)).toMatchObject({ copied: false, copyFailed: true });
    expect(copiedStage(startStage(), true)).toEqual(startStage());
  });

  it("closing clears the password", () => {
    const done = answeredStage(ok({ temporaryPassword: SECRET }));
    expect(JSON.stringify(done)).toContain(SECRET);
    expect(closedStage()).toEqual(startStage());
    expect(JSON.stringify(closedStage())).not.toContain(SECRET);
  });
});

describe("what the dialog shows", () => {
  const html = (stage: Parameters<typeof ResetPasswordBody>[0]["stage"]) => renderToStaticMarkup(<ResetPasswordBody stage={stage} name="Rana Ahmed" onCopy={() => undefined} />);

  it("confirm step: asks first, names the trainee and shows no password", () => {
    const out = html(startStage());
    expect(out).toContain("Reset the password of Rana Ahmed?");
    expect(out).toContain("signed out everywhere");
    expect(out).not.toContain("Temporary password");
    expect(out).not.toContain("Copy");
  });

  it("confirm step after a failure: shows the message as an alert", () => {
    const out = html({ step: "confirm", error: "Cannot reach the server. Is the API running?" });
    expect(out).toContain('role="alert"');
    expect(out).toContain("Cannot reach the server. Is the API running?");
  });

  it("working step: no error and no password", () => {
    const out = html(workingStage());
    expect(out).not.toContain('role="alert"');
    expect(out).not.toContain("Temporary password");
  });

  it("one-time step: the password, a Copy button and the exact shown-once text", () => {
    const out = html(answeredStage(ok({ temporaryPassword: SECRET })));
    expect(out).toContain(SECRET);
    expect(out).toContain('aria-label="Copy temporary password"');
    expect(out).toContain(">Copy<");
    expect(out).toContain("Shown only once. Give it to the trainee in person or on a private channel. They must choose a new password at the first sign-in.");
    expect(SHOWN_ONCE_TEXT).toContain("Shown only once.");
  });

  it("one-time step: says Copied after a copy, and asks to copy by hand when it failed", () => {
    const done = answeredStage(ok({ temporaryPassword: SECRET }));
    expect(html(copiedStage(done, true))).toContain(">Copied<");
    expect(html(copiedStage(done, false))).toContain("copy it by hand");
  });

  it("after the dialog closed, nothing of the password is left to render", () => {
    expect(html(closedStage())).not.toContain(SECRET);
  });
});

describe("the password is kept nowhere else", () => {
  it("the reset files never touch the URL, the browser storage, a store or the console", () => {
    for (const file of ["../../../src/features/directory/components/reset-password-dialog.tsx", "../../../src/features/directory/reset-password-state.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(source).not.toMatch(/localStorage|sessionStorage|console\.|router\.|history\.|location\.|document\.cookie|indexedDB|createContext|zustand/);
    }
  });
});
