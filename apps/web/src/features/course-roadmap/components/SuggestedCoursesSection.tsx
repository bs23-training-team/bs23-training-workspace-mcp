"use client";

import { useCallback, useEffect, useState } from "react";
import type { SuggestedCourse } from "@bs23/contracts";
import { ConfirmDialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, Loading, Table } from "@/components/ui/ui";
import { assignSuggestedCourse, dismissSuggestedCourse, fetchSuggestedCourses } from "../api";
import { errorMessage } from "../errors";
import { isTitleRunning, type RunningDraft } from "../generate-progress";
import { SUGGESTED_EMPTY, assignBody, assignedMessage, defaultSelection, dismissQuestion, mergeKept, toggleSelection } from "../suggested-courses";
import { SuggestedRowView } from "./SuggestedRowView";

type Props = {
  /** The running drafts of the page: a change here (a draft started or finished) reads the suggestions again. */
  drafts: RunningDraft[];
  /** A change in the number of courses reads the suggestions again. */
  courseCount: number;
  /** The page's own generate: it starts the draft at once, with no confirm. */
  onGenerate: (title: string) => void;
};

/** The "Suggested courses" board on the PM's Learning Roadmap: one row per suggested course, grouped across trainees. */
export function SuggestedCoursesSection({ drafts, courseCount, onGenerate }: Props) {
  const [items, setItems] = useState<SuggestedCourse[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selection, setSelection] = useState<Record<string, string[]>>({});
  const [dueDates, setDueDates] = useState<Record<string, string>>({});
  const [assigning, setAssigning] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Trainees the PM assigned here: the API stops listing a suggestion once it is approved, so the row stays as Assigned until reload.
  const [kept, setKept] = useState<Record<string, string[]>>({});

  const [dismissing, setDismissing] = useState<SuggestedCourse | null>(null);

  const refreshKey = `${courseCount}:${drafts.map((draft) => draft.draftId).join(",")}`;

  const load = useCallback(async () => {
    try {
      const fetched = (await fetchSuggestedCourses()).items;
      setItems((previous) => mergeKept(fetched, kept, previous ?? []));
      setError(null);
    } catch (e) {
      setError(errorMessage(e, "Could not load the suggested courses."));
    }
  }, [kept]);

  // The load is started in a microtask, so no state is set synchronously in the effect body.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `kept` changes after an assign, which must not read the list again
  useEffect(() => void Promise.resolve().then(load), [refreshKey]);

  const toggle = (key: string) => {
    const item = items?.find((candidate) => candidate.key === key);
    if (!item) return;
    setExpanded((current) => (current === key ? null : key));
    setSelection((current) => (current[key] ? current : { ...current, [key]: defaultSelection(item) }));
  };

  const assign = async (item: SuggestedCourse) => {
    if (!item.courseId) return;
    const userIds = selection[item.key] ?? [];
    setAssigning(item.key);
    setErrors((current) => ({ ...current, [item.key]: "" }));
    try {
      const result = await assignSuggestedCourse(assignBody(item.courseId, userIds, dueDates[item.key] ?? ""));
      setKept((current) => ({ ...current, [item.key]: [...(current[item.key] ?? []), ...userIds] }));
      setItems((current) => mergeKept(current ?? [], { ...kept, [item.key]: [...(kept[item.key] ?? []), ...userIds] }, current ?? []));
      setMessages((current) => ({ ...current, [item.key]: assignedMessage(result) }));
      setExpanded(null);
    } catch (e) {
      setErrors((current) => ({ ...current, [item.key]: errorMessage(e, "Could not assign the course.") }));
    } finally {
      setAssigning(null);
    }
  };

  const dismiss = async (item: SuggestedCourse) => {
    setErrors((current) => ({ ...current, [item.key]: "" }));
    try {
      await dismissSuggestedCourse(item.key);
      setItems((current) => (current ?? []).filter((candidate) => candidate.key !== item.key));
    } catch (e) {
      setErrors((current) => ({ ...current, [item.key]: errorMessage(e, "Could not dismiss the course.") }));
      void load();
    }
  };

  return (
    <section className="mb-8" aria-labelledby="suggested-courses-heading">
      <h2 id="suggested-courses-heading" className="mb-3 text-base font-semibold text-ink">
        Suggested courses{items ? ` (${items.length})` : ""}
      </h2>
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : items === null ? (
        <Loading label="Loading the suggested courses…" />
      ) : items.length === 0 ? (
        <EmptyState title="Nothing suggested" description={SUGGESTED_EMPTY} />
      ) : (
        <Table head={["Course", "Priority", "Status", "Action"]}>
          {items.map((item) => (
            <SuggestedRowView
              key={item.key}
              item={item}
              expanded={expanded === item.key}
              selected={selection[item.key] ?? []}
              dueDate={dueDates[item.key] ?? ""}
              assigning={assigning === item.key}
              starting={isTitleRunning(drafts, item.title)}
              message={messages[item.key]}
              error={errors[item.key]}
              onGenerate={onGenerate}
              onToggle={toggle}
              onToggleTrainee={(key, userId) => setSelection((current) => ({ ...current, [key]: toggleSelection(item, current[key] ?? [], userId) }))}
              onDueDate={(key, value) => setDueDates((current) => ({ ...current, [key]: value }))}
              onAssign={(row) => void assign(row)}
              onDismiss={setDismissing}
            />
          ))}
        </Table>
      )}
      <ConfirmDialog
        open={dismissing !== null}
        title="Dismiss this suggested course?"
        message={dismissing ? dismissQuestion(dismissing) : ""}
        confirmLabel="Dismiss"
        onConfirm={() => dismissing && void dismiss(dismissing)}
        onClose={() => setDismissing(null)}
      />
    </section>
  );
}
