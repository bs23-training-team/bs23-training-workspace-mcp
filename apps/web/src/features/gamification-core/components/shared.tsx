"use client";

// Small pieces the gamification-core screens have in common.

import { useState, type ReactNode } from "react";
import type { XpSource } from "@bs23/contracts";
import type { Loaded } from "../hooks";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { Alert, Button, ErrorState, Loading } from "@/components/ui/ui";
import type { Result } from "@/lib/result";

export const SOURCE_LABEL: Record<XpSource, string> = {
  ON_TIME_SPRINT: "On-time sprint",
  VERIFIED_MODULE: "Module completed",
  FINAL_ASSESSMENT: "Progress Check",
  KUDOS: "Kudos",
  QUEST: "Quest",
  MANUAL_ADJUSTMENT: "Manual adjustment",
  STREAK_MILESTONE: "Streak milestone",
};

/** Loading, the API's error message, then the data. The last data stays on screen when a reload fails. */
export function Answer<T>({ read, children }: { read: Loaded<T>; children: (data: T) => ReactNode }) {
  if (read.data === undefined) return read.error ? <ErrorState message={read.error} onRetry={read.reload} /> : <Loading />;
  return (
    <>
      {read.error && <ErrorState message={read.error} onRetry={read.reload} />}
      {children(read.data)}
    </>
  );
}

/** In place of the buttons on a row the signed-in PM may read but not change. */

export type ChangeDialogProps<T> = {
  title: string;
  confirmLabel: string;
  /** The message shown after the change is saved. */
  savedText: string | ((data: T | undefined) => string);
  send: () => Promise<Result<T>>;
  onClose: () => void;
  /** Called after every answer of the API, so the lists show what the API has now. */
  onAnswer: () => void;
  children: ReactNode;
};

/** One change in a dialog: sends it, shows the API's message when it is refused, closes when it is saved. */
export function ChangeDialog<T>({ title, confirmLabel, savedText, send, onClose, onAnswer, children }: ChangeDialogProps<T>) {
  const toast = useToast();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const close = () => {
    if (!saving) onClose();
  };

  async function confirm() {
    setSaving(true);
    const result = await send();
    setSaving(false);
    onAnswer();
    if (!result.ok) return setError(result.error);
    toast(typeof savedText === "string" ? savedText : savedText(result.data));
    onClose();
  }

  return (
    <Dialog
      open
      onClose={close}
      title={title}
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={close}>
            Cancel
          </Button>
          <Button loading={saving} onClick={confirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {error && <Alert tone="red">{error}</Alert>}
      <fieldset disabled={saving} className="space-y-4">
        {children}
      </fieldset>
    </Dialog>
  );
}
