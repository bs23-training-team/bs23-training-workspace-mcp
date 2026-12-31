"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { NotificationItem } from "@bs23/contracts";
import { Bell } from "lucide-react";
import { assessmentNotices, type AssessmentNotice } from "@/features/assessment/api";
import { errorText, getNotificationPreferences, getUnreadCount, listNotifications, markAllNotificationsRead, markNotificationRead } from "../api";
import { cn, timeAgo } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";

/** The Settings check box that also covers the assessment module's retake notices (they are computed by assessment, not saved as notices). */
const ASSESSMENT_GROUP = "Skill analysis assessment";

function storedNoticeIds(key: string): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (Array.isArray(value)) return value.filter((id): id is string => typeof id === "string");
  } catch {
    // Browsers can disable storage.
  }
  return [];
}

/** One line of the bell: a saved notice, or an assessment notice that assessment computes (a retake request or its decision). */
type Line =
  | { kind: "saved"; id: string; title: string; message: string; link: string | null; createdAt: string; unread: boolean }
  | { kind: "computed"; id: string; title: string; message: string; link: string; createdAt: string; unread: boolean; waits: boolean };

/**
 * The bell of the signed-in account. The notices, the unread count and "mark as read" come from the notifications API: a PM sees the
 * notices of the check boxes it left on, a user sees every notice. The retake notices of assessment are not saved as notices (assessment computes them),
 * so they are added here: for a PM they follow the "Skill analysis assessment" check box, and a request that waits for a decision always counts
 * as unread until it is decided.
 */
export function NotificationBell({ userId, showAssessment = false }: { userId: string; showAssessment?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<NotificationItem[]>([]);
  const [savedUnread, setSavedUnread] = useState(0);
  const [computed, setComputed] = useState<AssessmentNotice[]>([]);
  const [assessmentOn, setAssessmentOn] = useState(true);
  const [seen, setSeen] = useState<string[]>([]);
  const [loadError, setLoadError] = useState("");
  const [assessmentError, setAssessmentError] = useState(false);
  const storageKey = `bs23:assessment-notices:read:${userId}`;
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (document.hidden) return;
    try {
      const [list, count] = await Promise.all([listNotifications(30), getUnreadCount()]);
      setSaved(list.items);
      setSavedUnread(count.count);
      setLoadError("");
    } catch (e) {
      setLoadError(errorText(e));
    }
    // A PM's check box can hide the assessment notices; a user has no check boxes, so the question is for a PM only.
    if (showAssessment) {
      try {
        const prefs = await getNotificationPreferences();
        setAssessmentOn(prefs.items.find((i) => i.group === ASSESSMENT_GROUP)?.enabled !== false);
      } catch {
        // Keep the last known state.
      }
    }
    try {
      const notices = await assessmentNotices();
      setSeen((ids) => [...new Set([...ids, ...storedNoticeIds(storageKey)])]);
      setComputed(notices);
      setAssessmentError(false);
    } catch {
      setAssessmentError(true);
    }
  }, [showAssessment, storageKey]);

  useEffect(() => {
    const run = () => void load();
    const syncSeen = (event: StorageEvent) => {
      if (event.key === storageKey) setSeen(storedNoticeIds(storageKey));
    };
    run();
    const interval = window.setInterval(run, 20_000);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", run);
    window.addEventListener("storage", syncSeen);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("storage", syncSeen);
    };
  }, [load, open, pathname, storageKey]);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [open]);

  function markComputedSeen(ids: string[]) {
    const next = [...new Set([...storedNoticeIds(storageKey), ...seen, ...ids])];
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* Keep the in-memory state. */
    }
    setSeen(next);
  }

  // The assessment module's notices that are already saved notices (the same id) are shown once, as saved notices. A PM that switched the assessment
  // check box off does not get the computed ones.
  const savedIds = new Set(saved.map((n) => n.id));
  const extra = computed.filter((n) => !savedIds.has(n.id) && (!showAssessment || assessmentOn));
  const lines: Line[] = [
    ...saved.map((n): Line => ({ kind: "saved", id: n.id, title: n.title, message: n.message, link: n.link, createdAt: n.createdAt, unread: n.readAt === null })),
    ...extra.map((n): Line => ({ kind: "computed", id: n.id, title: n.title, message: n.message, link: n.link, createdAt: n.createdAt, unread: !!n.awaitsDecision || !seen.includes(n.id), waits: !!n.awaitsDecision })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const unreadComputed = extra.filter((n) => n.awaitsDecision || !seen.includes(n.id));
  const clearableComputed = unreadComputed.filter((n) => !n.awaitsDecision);
  const unread = savedUnread + unreadComputed.length;
  const clearable = savedUnread > 0 || clearableComputed.length > 0;

  async function clickLine(line: Line) {
    setOpen(false);
    if (line.kind === "computed") {
      if (!line.waits) markComputedSeen([line.id]);
    } else if (line.unread) {
      try {
        await markNotificationRead(line.id);
        void load();
      } catch (e) {
        toast(errorText(e), "error");
      }
    }
    if (line.link) router.push(line.link);
  }

  async function markAll() {
    markComputedSeen(clearableComputed.map((n) => n.id));
    try {
      await markAllNotificationsRead();
      await load();
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="relative rounded-lg p-2 hover:bg-slate-100" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} aria-expanded={open}>
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white" aria-hidden />}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
            {clearable && (
              <button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => void markAll()} title="A retake request stays unread until you decide it">
                Mark all read
              </button>
            )}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {showAssessment && (
              <li className="border-b border-line px-4 py-3">
                <button className="text-sm font-medium text-brand-700 hover:underline" onClick={() => { setOpen(false); router.push("/pm/assessment"); }}>
                  Assessment inbox
                </button>
                {assessmentError && <p className="text-xs text-muted">Assessment notifications could not be loaded.</p>}
              </li>
            )}
            {loadError && <li className="px-4 py-3 text-sm text-red-700">{loadError}</li>}
            {!loadError && lines.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted">You&apos;re all caught up.</li>}
            {lines.map((line) => (
              <li key={`${line.kind}-${line.id}`}>
                <button className={cn("flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50", line.unread && "bg-brand-50/50")} onClick={() => void clickLine(line)}>
                  <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", line.unread ? "bg-brand-500" : "bg-transparent")} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{line.title}</span>
                    <span className="block text-sm text-muted">{line.message}</span>
                    <span className="block text-xs text-slate-400">{timeAgo(line.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
