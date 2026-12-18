"use client";

import { Button } from "@/components/ui/ui";

export const DISCARD_CONFIRM_TEXT = "Discard this draft? The lessons written so far are deleted.";

/**
 * The Discard button of a running draft card and its confirm step. It only draws: the card holds the state and does the request.
 */
export function DiscardDraftControl({
  confirming,
  busy,
  error,
  onAsk,
  onConfirm,
  onCancel,
}: {
  confirming: boolean;
  busy: boolean;
  error: string | null;
  onAsk: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mt-4 border-t border-brand-200 pt-3">
      {confirming ? (
        <div role="alertdialog" aria-label="Discard draft" className="space-y-2">
          <p className="text-sm text-ink">{DISCARD_CONFIRM_TEXT}</p>
          <div className="flex gap-2">
            <Button size="sm" variant="danger" loading={busy} onClick={onConfirm}>
              Discard
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={onCancel}>
              Keep
            </Button>
          </div>
        </div>
      ) : (
        <Button size="sm" variant="secondary" onClick={onAsk}>
          Discard draft
        </Button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
