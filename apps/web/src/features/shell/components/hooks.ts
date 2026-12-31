"use client";

import { useEffect } from "react";
import { useSessionUser, type SessionUser } from "@/features/auth";

/** The signed-in account, from the API. Pages render inside AppShell, which shows them only once it is known. */
export function useMe(): { user: SessionUser } {
  return { user: useSessionUser()! };
}

/** Browser leave warning while there are unsaved edits (SRS §4 data integrity). */
export function useUnsavedWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);
}
