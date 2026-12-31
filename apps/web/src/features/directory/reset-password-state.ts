import type { Result } from "@/lib/result";

/**
 * The steps of "Reset password" for one trainee. The temporary password exists only in the `done` step, which lives in the
 * dialog's own state: it is never put in the URL, the browser's storage, a global store or the console, and closing the dialog drops it.
 */
export type ResetStage =
  | { step: "confirm"; error: string }
  | { step: "working" }
  | { step: "done"; temporaryPassword: string; copied: boolean; copyFailed: boolean };

export const SHOWN_ONCE_TEXT =
  "Shown only once. Give it to the trainee in person or on a private channel. They must choose a new password at the first sign-in.";

export const startStage = (): ResetStage => ({ step: "confirm", error: "" });

export const workingStage = (): ResetStage => ({ step: "working" });

/** The API's answer: the password for the one-time view, or a clear message back on the confirm step (archived user, network...). */
export function answeredStage(result: Result<{ temporaryPassword: string }>): ResetStage {
  if (result.ok && result.data?.temporaryPassword) return { step: "done", temporaryPassword: result.data.temporaryPassword, copied: false, copyFailed: false };
  return { step: "confirm", error: result.ok ? "The server did not send a temporary password. Try again." : result.error };
}

export function copiedStage(stage: ResetStage, success: boolean): ResetStage {
  return stage.step === "done" ? { ...stage, copied: success, copyFailed: !success } : stage;
}

/** Closing the dialog forgets the password: the next state has none. */
export const closedStage = (): ResetStage => startStage();
