"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Button } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { resetTraineePassword } from "../api";
import { answeredStage, closedStage, copiedStage, SHOWN_ONCE_TEXT, startStage, workingStage, type ResetStage } from "../reset-password-state";

/** What the dialog shows for a step. Pure, so it can be tested without a browser. */
export function ResetPasswordBody({ stage, name, onCopy }: { stage: ResetStage; name: string; onCopy: () => void }) {
  if (stage.step === "done") {
    return (
      <>
        <p className="text-sm">The password of {name} was reset. They are signed out everywhere and the old password no longer works.</p>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
          <div className="min-w-0">
            <p className="text-xs text-muted">Temporary password</p>
            <p className="break-all font-mono text-sm" data-testid="temporary-password">
              {stage.temporaryPassword}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={onCopy} aria-label="Copy temporary password">
            {stage.copied ? "Copied" : "Copy"}
          </Button>
        </div>
        {stage.copyFailed && <Alert tone="amber">The password could not be copied. Select it and copy it by hand.</Alert>}
        <p role="status" className="text-sm font-medium text-amber-800">
          {SHOWN_ONCE_TEXT}
        </p>
      </>
    );
  }
  return (
    <>
      <p className="text-sm">
        Reset the password of {name}? A new temporary password is made and the current one stops working. {name} is signed out everywhere. You will see the temporary password once.
      </p>
      {stage.step === "confirm" && stage.error && <Alert tone="red">{stage.error}</Alert>}
    </>
  );
}

/**
 * "Reset password" for a trainee (POST /auth/accounts/trainees/:userId/reset-password): a confirm step, then the temporary
 * password once. The API checks every rule (the user is in the workspace, not archived); this dialog shows what came back.
 * The password is kept only in this component's state and is dropped when the dialog closes.
 */
export function ResetPasswordDialog({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  const [stage, setStage] = useState<ResetStage>(startStage);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reset = async () => {
    setStage(workingStage());
    const result = await resetTraineePassword(userId);
    if (mounted.current) setStage(answeredStage(result));
  };

  const copy = async () => {
    if (stage.step !== "done") return;
    try {
      await navigator.clipboard.writeText(stage.temporaryPassword);
      setStage((current) => copiedStage(current, true));
    } catch {
      setStage((current) => copiedStage(current, false));
    }
  };

  const close = () => {
    setStage(closedStage()); // the password is gone from the state before the dialog leaves
    onClose();
  };

  return (
    <Dialog
      open
      onClose={close}
      persistent={stage.step === "done"} // the password is shown once: only Done closes it, not Escape or a click outside
      title={stage.step === "done" ? "Temporary password" : "Reset password"}
      footer={
        stage.step === "done" ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close} disabled={stage.step === "working"}>
              Cancel
            </Button>
            <Button onClick={reset} disabled={stage.step === "working"}>
              {stage.step === "working" ? "Resetting…" : "Reset password"}
            </Button>
          </>
        )
      }
    >
      <ResetPasswordBody stage={stage} name={name} onCopy={copy} />
    </Dialog>
  );
}
