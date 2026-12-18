"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/ui";
import { ApiError } from "@/lib/api-client";
import { discardCourseDraft, fetchCourseDraft } from "../api";
import { errorMessage } from "../errors";
import { DiscardDraftControl } from "./DiscardDraftControl";
import { COURSE_POLL_MS, canDiscard, draftNotice, draftStage, isDraftGone, type CourseDraftState, type RunningDraft } from "../generate-progress";

/**
 * The progress card of one AI course being written. It asks `GET /courses/drafts/:id` now and then every 15 seconds on its own,
 * so several cards follow several drafts at once. It tells the page about each answer, and once about the DONE one.
 */
export function RunningDraftCard({
  draft,
  onProgress,
  onDone,
  onDiscarded,
  onGone,
}: {
  draft: RunningDraft;
  onProgress: (draftId: string, state: CourseDraftState) => void;
  onDone: (draft: RunningDraft, state: CourseDraftState) => void;
  /** The draft was discarded (or was already gone): the page drops the card. */
  onDiscarded: (draft: RunningDraft) => void;
  /** The draft no longer exists (its AI task was cancelled): the page drops the card. */
  onGone: (draft: RunningDraft) => void;
}) {
  const { draftId, title, progress } = draft;
  // The page's callbacks change on every render; the polling must not restart for that.
  const callbacks = useRef({ onProgress, onDone, onGone, title });
  useEffect(() => {
    callbacks.current = { onProgress, onDone, onGone, title };
  });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);

  async function discard() {
    setBusy(true);
    setDiscardError(null);
    try {
      await discardCourseDraft(draftId);
      onDiscarded(draft);
    } catch (error) {
      // 404: somebody already removed it, so the card has nothing left to show.
      if (error instanceof ApiError && error.status === 404) onDiscarded(draft);
      else {
        setDiscardError(errorMessage(error, "The draft could not be discarded."));
        setConfirming(false);
      }
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const state = await fetchCourseDraft(draftId);
        if (cancelled) return;
        if (state.status === "DONE" && state.courseId) {
          callbacks.current.onDone({ draftId, title: callbacks.current.title, progress: state }, state);
          return;
        }
        callbacks.current.onProgress(draftId, state);
      } catch (error) {
        if (cancelled) return;
        if (isDraftGone(error)) {
          callbacks.current.onGone({ draftId, title: callbacks.current.title, progress: null });
          return;
        }
        // Any other failed check is tried again at the next tick.
      }
      if (!cancelled) timer = setTimeout(() => void check(), COURSE_POLL_MS);
    };
    void check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [draftId]);

  return (
    <li className="flex flex-col rounded-xl border-2 border-dashed border-brand-300 bg-brand-50 p-5" aria-busy>
      <div className="flex items-center gap-2">
        <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" aria-hidden />
        <Badge tone="blue">{draftStage(progress?.status)}</Badge>
      </div>
      <p className="mt-3 text-sm font-semibold text-ink">Generating &apos;{title}&apos;...</p>
      <p className="mt-1 text-sm text-muted">
        {draftNotice(progress ?? { lessonsReady: 0, lessonsTotal: 0, waitingForPm: false })}
      </p>
      {progress?.waitingForPm && (
        <Link href="/pm/ai-tasks" className="mt-1 text-sm font-medium text-brand-700 hover:underline">
          Open the AI tasks page
        </Link>
      )}
      <div className="mt-4 space-y-2" aria-hidden>
        <div className="h-3 w-full animate-pulse rounded bg-brand-100" />
        <div className="h-3 w-4/5 animate-pulse rounded bg-brand-100" />
      </div>
      {canDiscard(progress?.status) && (
        <DiscardDraftControl
          confirming={confirming}
          busy={busy}
          error={discardError}
          onAsk={() => setConfirming(true)}
          onConfirm={() => void discard()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </li>
  );
}
