"use client";

// /pm/courses: the courses, and the AI courses that are being written. Several can be written at the same time (the API allows
// 3 generations a PM an hour): each running draft has its own card that follows it every 15 seconds. The running drafts are read
// from GET /courses/drafts on load, so a reload keeps the progress view.

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, EmptyState, ErrorState, PageHeader } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import {
  CourseCard,
  RunningDraftCard,
  addRunningDraft,
  errorMessage,
  fetchCourseDrafts,
  fetchCourses,
  generateCourse,
  isDraftStart,
  isTitleRunning,
  mergeRunningDrafts,
  removeRunningDraft,
  runningFromList,
  updateRunningProgress,
  type Course,
  type CourseDraftState,
  type RunningDraft,
} from "@/features/course-roadmap";

/** A generation the API refused or could not start (for example the limit of 3 an hour). It stays on the page until retried. */
type FailedGeneration = { title: string; message: string };

export default function CoursesPage() {
  return (
    <Suspense fallback={<div className="h-52 animate-pulse rounded-xl border border-line bg-white" />}>
      <CoursesList />
    </Suspense>
  );
}

function CoursesList() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();

  const requestedTitle = (searchParams.get("generate") ?? "").trim();

  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  // Several courses can be written at the same time: one card per running draft. The list is also read from the API on load,
  // so a reload keeps the progress view. `draftsRef` holds the same list for callbacks that must see the latest value.
  const [drafts, setDrafts] = useState<RunningDraft[]>([]);
  const draftsRef = useRef<RunningDraft[]>([]);
  const [failures, setFailures] = useState<FailedGeneration[]>([]);
  const [draftsError, setDraftsError] = useState<string | null>(null);
  // Titles whose POST /courses/generate is on its way: a double click on the same title must not send two requests.
  const inFlight = useRef(new Set<string>());
  // The title from ?generate=... is only a request: the PM still has to confirm it.
  // `dismissed` is the title the PM already answered, so the question does not come back on its own.
  const [dismissed, setDismissed] = useState<string | null>(null);

  const loadCourses = useCallback(async () => {
    setListError(null);
    try {
      const loaded = await fetchCourses();
      setCourses(loaded);
    } catch (e) {
      setListError(errorMessage(e, "Could not load the courses."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // The load is started in a microtask, so no state is set synchronously in the effect body.
    void Promise.resolve().then(() => loadCourses());
  }, [loadCourses]);

  const changeDrafts = useCallback((change: (list: RunningDraft[]) => RunningDraft[]) => {
    draftsRef.current = change(draftsRef.current);
    setDrafts(draftsRef.current);
  }, []);

  const loadDrafts = useCallback(async () => {
    setDraftsError(null);
    try {
      const items = await fetchCourseDrafts();
      changeDrafts((current) => mergeRunningDrafts(current, runningFromList(items)));
    } catch (e) {
      setDraftsError(errorMessage(e, "Could not load the courses that are being written."));
    }
  }, [changeDrafts]);

  useEffect(() => {
    void Promise.resolve().then(() => loadDrafts());
  }, [loadDrafts]);

  // The number of assignees of a course, as the list reported it. The cards send the new number
  // after an assign or an unassign, so the header follows without reading the list again.
  const setAssigneeCount = useCallback((courseId: string, count: number) => {
    setCourses((current) =>
      current.map((course) => (course.id === courseId ? { ...course, assigneeCount: count } : course)),
    );
  }, []);

  const runGenerate = useCallback(
    async (title: string) => {
      const key = title.trim().toLowerCase();
      if (inFlight.current.has(key)) return; // the same title is already on its way
      if (isTitleRunning(draftsRef.current, title)) {
        toast(`"${title}" is already being written.`);
        return;
      }
      inFlight.current.add(key);
      setFailures((current) => current.filter((f) => f.title !== title));
      try {
        const started = await generateCourse(title);
        // The query parameter goes away so a reload does not start the AI again.
        router.replace("/pm/courses");
        if (isDraftStart(started)) {
          changeDrafts((list) => addRunningDraft(list, { draftId: started.draftId, title, progress: null }));
        } else {
          // A course with this title already exists.
          await loadCourses();
        }
      } catch (e) {
        const message = errorMessage(e, "The course could not be generated.");
        setFailures((current) => [{ title, message }, ...current.filter((f) => f.title !== title)]);
      } finally {
        inFlight.current.delete(key);
      }
    },
    [changeDrafts, loadCourses, router, toast],
  );

  const onDraftProgress = useCallback(
    (draftId: string, state: CourseDraftState) => changeDrafts((list) => updateRunningProgress(list, draftId, state)),
    [changeDrafts],
  );

  const onDraftDiscarded = useCallback(
    (draft: RunningDraft) => {
      changeDrafts((list) => removeRunningDraft(list, draft.draftId));
      toast(`"${draft.title}" was discarded.`);
    },
    [changeDrafts, toast],
  );

  // The draft was deleted because its AI task was cancelled: the card goes away.
  const onDraftGone = useCallback(
    (draft: RunningDraft) => {
      changeDrafts((list) => removeRunningDraft(list, draft.draftId));
      toast(`"${draft.title}" was cancelled and removed.`);
    },
    [changeDrafts, toast],
  );

  // A draft is DONE: tell the PM and read the courses again. The course opens by itself only when it was the only one being written.
  const onDraftDone = useCallback(
    (draft: RunningDraft, state: CourseDraftState) => {
      const onlyOne =
        draftsRef.current.length === 1 && draftsRef.current[0]?.draftId === draft.draftId && inFlight.current.size === 0;
      changeDrafts((list) => removeRunningDraft(list, draft.draftId));
      toast(`"${draft.title}" is ready.`);
      void loadCourses();
      if (onlyOne && state.courseId) router.push(`/pm/courses/${state.courseId}`);
    },
    [changeDrafts, loadCourses, router, toast],
  );

  // ?generate=<title> asks for the title; it never starts the generation on its own.
  const pendingTitle = requestedTitle && requestedTitle !== dismissed ? requestedTitle : null;

  const cancelPending = () => {
    setDismissed(requestedTitle);
    // The parameter goes away too, so a reload does not ask again.
    router.replace("/pm/courses");
  };

  const startPending = () => {
    const title = pendingTitle;
    if (!title) return;
    setDismissed(title);
    void runGenerate(title);
  };

  const retryGenerate = (title: string) => void runGenerate(title);

  return (
    <div>
      <PageHeader
        title="Learning Roadmap"
        description="Courses for your trainees. Open one to see its roadmap: the modules to work through, in order."
      />

      {pendingTitle && (
        <div className="mb-4 rounded-xl border border-brand-200 bg-brand-50 p-4" role="note">
          <p className="text-sm font-semibold text-ink">Generate &apos;{pendingTitle}&apos;?</p>
          <p className="mt-1 text-sm text-muted">
            The AI writes the whole course: outline, lessons, references and videos. This takes a few minutes.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={startPending}>
              Generate
            </Button>
            <Button size="sm" variant="secondary" onClick={cancelPending}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {draftsError && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4" role="alert">
          <p className="text-sm text-red-800">{draftsError}</p>
          <Button size="sm" variant="secondary" onClick={() => void loadDrafts()}>
            Retry
          </Button>
        </div>
      )}

      {loading ? (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy>
          {Array.from({ length: 6 }).map((_, i) => (
            <li key={i} className="h-52 animate-pulse rounded-xl border border-line bg-white" />
          ))}
          <span className="sr-only">Loading the courses…</span>
        </ul>
      ) : listError ? (
        <ErrorState message={listError} onRetry={() => void loadCourses()} />
      ) : courses.length === 0 && drafts.length === 0 && failures.length === 0 ? (
        <EmptyState
          title="No courses yet"
          description="Courses appear here once they are generated. A skill assessment can suggest one for you to create."
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {failures.map((failure) => (
            <li key={failure.title} className="flex flex-col rounded-xl border border-red-200 bg-red-50 p-5" role="alert">
              <Badge tone="red">Generation failed</Badge>
              <p className="mt-3 text-sm font-semibold text-ink">Could not generate &apos;{failure.title}&apos;</p>
              <p className="mt-1 text-sm text-red-800">{failure.message}</p>
              <div className="mt-4">
                <Button size="sm" variant="secondary" onClick={() => retryGenerate(failure.title)}>
                  Retry
                </Button>
              </div>
            </li>
          ))}

          {drafts.map((draft) => (
            <RunningDraftCard key={draft.draftId} draft={draft} onProgress={onDraftProgress} onDone={onDraftDone} onDiscarded={onDraftDiscarded} onGone={onDraftGone} />
          ))}

          {courses.map((course) => (
            <li key={course.id}>
              <CourseCard
                course={course}
                basePath="/pm/courses"
                assignable
                onAssigneeCountChange={setAssigneeCount}
              />
            </li>
          ))}
        </ul>
      )}

      <p className="mt-6 text-xs text-muted">
        Want a specific course? Ask for it in a skill assessment.
      </p>
    </div>
  );
}
