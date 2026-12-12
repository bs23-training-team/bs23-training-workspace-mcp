"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, EmptyState, ErrorState, PageHeader } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import {
  COURSE_POLL_MS,
  CourseCard,
  draftNotice,
  draftStage,
  errorMessage,
  fetchCourseDraft,
  fetchCourses,
  generateCourse,
  isDraftStart,
  type Course,
  type CourseDraftState,
} from "@/features/course-roadmap";

type GenerateState =
  | { status: "idle" }
  | { status: "running"; title: string; draftId: string; progress: CourseDraftState | null }
  | { status: "failed"; title: string; message: string };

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
  const [generate, setGenerate] = useState<GenerateState>({ status: "idle" });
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

  // The generation takes minutes, so a second click must not start it again.
  const runningRef = useRef(false);

  // The number of assignees of a course, as the list reported it. The cards send the new number
  // after an assign or an unassign, so the header follows without reading the list again.
  const setAssigneeCount = useCallback((courseId: string, count: number) => {
    setCourses((current) =>
      current.map((course) => (course.id === courseId ? { ...course, assigneeCount: count } : course)),
    );
  }, []);

  const runGenerate = useCallback(
    async (title: string) => {
      if (runningRef.current) return;
      runningRef.current = true;
      try {
        const started = await generateCourse(title);
        // The query parameter goes away so a reload does not start the AI again.
        router.replace("/pm/courses");
        if (isDraftStart(started)) {
          setGenerate({ status: "running", title, draftId: started.draftId, progress: null });
        } else {
          // A course with this title already exists.
          await loadCourses();
          setGenerate({ status: "idle" });
          runningRef.current = false;
        }
      } catch (e) {
        setGenerate({ status: "failed", title, message: errorMessage(e, "The course could not be generated.") });
        runningRef.current = false;
      }
    },
    [loadCourses, router],
  );

  // While a draft is being written the page asks how far it is, now and then every 15 seconds. When the course is built it opens.
  const runningDraft = generate.status === "running" ? generate : null;
  const runningDraftId = runningDraft?.draftId ?? null;
  const runningTitle = runningDraft?.title ?? "";
  useEffect(() => {
    if (!runningDraftId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const state = await fetchCourseDraft(runningDraftId);
        if (cancelled) return;
        if (state.status === "DONE" && state.courseId) {
          runningRef.current = false;
          toast(`"${runningTitle}" is ready.`);
          router.push(`/pm/courses/${state.courseId}`);
          return;
        }
        setGenerate((current) =>
          current.status === "running" && current.draftId === runningDraftId ? { ...current, progress: state } : current,
        );
      } catch {
        // A failed check is tried again at the next tick.
      }
      if (!cancelled) timer = setTimeout(() => void check(), COURSE_POLL_MS);
    };
    void check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [runningDraftId, runningTitle, router, toast]);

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

  const retryGenerate = () => {
    if (generate.status === "failed") void runGenerate(generate.title);
  };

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

      {loading ? (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy>
          {Array.from({ length: 6 }).map((_, i) => (
            <li key={i} className="h-52 animate-pulse rounded-xl border border-line bg-white" />
          ))}
          <span className="sr-only">Loading the courses…</span>
        </ul>
      ) : listError ? (
        <ErrorState message={listError} onRetry={() => void loadCourses()} />
      ) : courses.length === 0 && generate.status !== "running" && generate.status !== "failed" ? (
        <EmptyState
          title="No courses yet"
          description="Courses appear here once they are generated. A skill assessment can suggest one for you to create."
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {generate.status === "running" && (
            <li className="flex flex-col rounded-xl border-2 border-dashed border-brand-300 bg-brand-50 p-5" aria-busy>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" aria-hidden />
                <Badge tone="blue">{draftStage(generate.progress?.status)}</Badge>
              </div>
              <p className="mt-3 text-sm font-semibold text-ink">Generating &apos;{generate.title}&apos;...</p>
              <p className="mt-1 text-sm text-muted">
                {draftNotice(generate.progress ?? { lessonsReady: 0, lessonsTotal: 0, waitingForPm: false })}
              </p>
              {generate.progress?.waitingForPm && (
                <Link href="/pm/ai-tasks" className="mt-1 text-sm font-medium text-brand-700 hover:underline">
                  Open the AI tasks page
                </Link>
              )}
              <div className="mt-4 space-y-2" aria-hidden>
                <div className="h-3 w-full animate-pulse rounded bg-brand-100" />
                <div className="h-3 w-4/5 animate-pulse rounded bg-brand-100" />
              </div>
            </li>
          )}

          {generate.status === "failed" && (
            <li className="flex flex-col rounded-xl border border-red-200 bg-red-50 p-5" role="alert">
              <Badge tone="red">Generation failed</Badge>
              <p className="mt-3 text-sm font-semibold text-ink">Could not generate &apos;{generate.title}&apos;</p>
              <p className="mt-1 text-sm text-red-800">{generate.message}</p>
              <div className="mt-4">
                <Button size="sm" variant="secondary" onClick={retryGenerate}>
                  Retry
                </Button>
              </div>
            </li>
          )}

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
