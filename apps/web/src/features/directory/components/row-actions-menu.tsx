"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/ui";

/** The choices of the menu that open a dialog. "View profile" is a link, so it is not in this list. */
export type RowAction = "edit" | "archive" | "billing";

const itemClass = "flex w-full items-center rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-50";

/**
 * The items of the Actions menu of one row in the Central R&D view. A user the PM does not manage can only be viewed.
 * Pure, so it can be tested without a browser.
 */
export function RowActionItems({ userId, canChange, onPick }: { userId: string; canChange: boolean; onPick: (action: RowAction) => void }) {
  return (
    <div role="menu">
      <Link role="menuitem" href={`/pm/trainees/${encodeURIComponent(userId)}`} className={itemClass}>
        View profile
      </Link>
      {canChange && (
        <>
          <button type="button" role="menuitem" className={itemClass} onClick={() => onPick("edit")}>
            Edit
          </button>
          <button type="button" role="menuitem" className={itemClass} onClick={() => onPick("archive")}>
            Archive
          </button>
          <button type="button" role="menuitem" className={itemClass} onClick={() => onPick("billing")}>
            Change billing
          </button>
        </>
      )}
    </div>
  );
}

/**
 * The "Actions" button of a row. The menu is drawn on the page itself (not inside the table), so the scrolling table never
 * cuts it. It closes on Escape, on a click outside, on scroll and when a choice is made.
 */
export function RowActionsMenu({ userId, name, canChange, onPick }: { userId: string; name: string; canChange: boolean; onPick: (action: RowAction) => void }) {
  const [place, setPlace] = useState<{ top: number; right: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const open = place !== null;

  useEffect(() => {
    if (!open) return;
    const close = () => setPlace(null);
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggle = () => {
    if (open) return setPlace(null);
    const box = button.current?.getBoundingClientRect();
    if (box) setPlace({ top: box.bottom + 4, right: window.innerWidth - box.right });
  };

  return (
    <>
      <Button ref={button} size="sm" variant="secondary" aria-haspopup="menu" aria-expanded={open} aria-label={`Actions for ${name}`} onClick={toggle}>
        Actions <ChevronDown className="h-3.5 w-3.5" aria-hidden />
      </Button>
      {place &&
        createPortal(
          <div ref={menu} style={{ position: "fixed", top: place.top, right: place.right }} className="z-50 w-44 rounded-xl border border-line bg-white p-1 shadow-lg">
            <RowActionItems
              userId={userId}
              canChange={canChange}
              onPick={(action) => {
                setPlace(null);
                onPick(action);
              }}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
