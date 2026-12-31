"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Scrim } from "./scrim";

/** A normal dialog closes on Escape and on a click outside it. A persistent one (opt-in) closes only from its own buttons. */
export const closesOnEscape = (key: string, persistent?: boolean) => key === "Escape" && !persistent;
export const closesOnBackdropClick = (persistent?: boolean) => !persistent;

/** The width of the box on a screen wider than a phone. `full` is for a table (the user upload): almost the whole window. Default: `wide` or the normal width. */
export type DialogSize = "full";
/** The class of the box's maximum width. `wide` and the normal width are the same as before; only `size="full"` is new. */
export const dialogWidth = (wide?: boolean, size?: DialogSize) => (size === "full" ? "sm:max-w-[min(96vw,90rem)]" : wide ? "sm:max-w-3xl" : "sm:max-w-lg");

/**
 * Accessible dialog: focus trap, Escape to close, focus restore (SRS §4 accessibility).
 * `persistent` is for a dialog that holds something shown only once (a temporary password): Escape, a click outside and the
 * corner X do nothing, so only the buttons in the dialog close it. Default: off, every other dialog is unchanged.
 */
export function Dialog({ open, onClose, title, children, footer, wide, size, persistent }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean; size?: DialogSize; persistent?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  const persistentRef = useRef(persistent);
  useEffect(() => {
    onCloseRef.current = onClose;
    persistentRef.current = persistent;
  });

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const focusables = () => Array.from(node?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])') ?? []);
    (focusables()[1] ?? focusables()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (closesOnEscape(e.key, persistentRef.current)) {
        e.preventDefault();
        onCloseRef.current();
      }
      if (e.key === "Tab") {
        const f = focusables();
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus();
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;
  // Rendered in <body>: inside the sticky, blurred top bar a fixed overlay would be clipped to the bar.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-4">
      {closesOnBackdropClick(persistent) && <Scrim label="Close dialog" onClose={onClose} />}
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className={cn("relative max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white shadow-xl sm:rounded-2xl", dialogWidth(wide, size))}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-white px-5 py-4">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          {!persistent && (
            <button onClick={onClose} aria-label="Close dialog" className="rounded-md p-1 text-muted hover:bg-slate-100">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
        <div className="space-y-4 px-5 py-4">{children}</div>
        {footer && <div className="sticky bottom-0 flex justify-end gap-2 border-t border-line bg-white px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Asks before a destructive or irreversible action (NFR-07). */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <button onClick={onClose} className="inline-flex h-10 items-center rounded-lg border border-line bg-white px-4 text-sm font-medium hover:bg-slate-50">
            Cancel
          </button>
          <button
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className={cn("inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium text-white", danger ? "bg-red-600 hover:bg-red-700" : "bg-brand-600 hover:bg-brand-700")}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="text-sm text-ink">{message}</div>
    </Dialog>
  );
}
