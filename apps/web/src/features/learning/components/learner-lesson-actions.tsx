"use client";

// The learning actions of a lesson inside the learning roadmap: "Mark as done", and the progress of a topic.
//
// ## Why this is a separate component
//
// The lesson *content* is the course module's: the roadmap renders the markdown of the lesson, its references and
// the links to the neighbouring lessons. The *progress* of a lesson is the learning module's: only learning knows which
// lessons a learner has done, and the API that records it (`POST /learning/lessons/:id/complete`)
// belongs to learning. So the screen that reads the lesson stays the course module's, and learning mounts its own controls
// next to it.
//
// ## What the API decides, and what this screen decides
//
// Nothing about the rules lives here. The API decides whether a lesson may be completed, whether
// the learner is assigned to the course, and This screen asks
// and shows the answer.

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { completeLesson } from "../api";
import { useLesson, useTopic } from "../hooks";
import { Alert, Badge, Button, ProgressBar } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";

/**
 * "Mark as done" for one lesson.
 *
 * The state is the API's: the screen sends `POST /learning/lessons/:id/complete` and shows what
 * came back. A lesson that was already done is not sent again — the button is gone — and a
 * request in flight cannot be started twice, because the button is disabled while it runs.
 */
export function LearnerLessonDone({
  lessonId,
  completed,
  onChanged,
  compact = false,
}: {
  lessonId: string;
  /** A small button for use inside a list row. */
  compact?: boolean;
  /** Whether the learner has already completed this lesson, as the API reported it. */
  completed: boolean;
  /** Called after the API accepted the completion, so the screen can refresh. */
  onChanged?: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The API's own answer is the state. `justCompleted` only covers the moment between the API
  // accepting the completion and the re-read that brings the new answer back.
  const [justCompleted, setJustCompleted] = useState(false);
  const done = completed || justCompleted;

  const markDone = async () => {
    // A second click while the request is running must not send a second request.
    if (busy) return;
    setBusy(true);
    setError("");
    const result = await completeLesson(lessonId, false);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setJustCompleted(true);
    toast(result.data!.completed ? "Lesson completed." : "This lesson was already completed.");
    onChanged?.();
  };

  return (
    <div className="space-y-3">
      {error && <Alert tone="red">{error}</Alert>}
      <div className="flex flex-wrap items-center gap-3">
        {done ? (
          <Badge tone="green">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Completed
          </Badge>
        ) : (
          <Button size={compact ? "sm" : undefined} variant={compact ? "secondary" : undefined} loading={busy} onClick={() => void markDone()}>
            Mark as done
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Everything learning adds to one lesson of the learning roadmap: "Mark as done".
 *
 * The lesson is read through the learning module's own endpoint, because only that read knows whether the learner
 * has done the lesson: the course module's lesson read carries the content, not the progress. The content itself
 * is left to the roadmap that already renders it — this component only adds the actions.
 */
export function LearnerLessonActions({
  courseId,
  lessonId,
}: {
  courseId: string;
  lessonId: string;
}) {
  const lesson = useLesson(courseId, lessonId);

  if (lesson.loading) return null;
  if (lesson.error) return <Alert tone="red">{lesson.error}</Alert>;
  if (!lesson.data) return null;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-line bg-white p-5">
        <h2 className="text-sm font-semibold text-ink">Your progress</h2>
        <div className="mt-3">
          <LearnerLessonDone lessonId={lesson.data.id} completed={lesson.data.completed} onChanged={lesson.reload} />
        </div>
      </div>
    </div>
  );
}

/**
 * Everything learning adds to one topic of the learning roadmap: how far the learner has come through it.
 *
 * The topic's own screen — its lessons and their recommended videos — is the course module's.
 */
export function LearnerTopicActions({
  courseId,
  moduleId,
}: {
  courseId: string;
  /** The module (topic) of the course. */
  moduleId: string;
}) {
  const topic = useTopic(courseId, moduleId);

  if (topic.loading) return null;
  if (topic.error) return <Alert tone="red">{topic.error}</Alert>;
  if (!topic.data) return null;

  const lessons = topic.data.lessons;
  const done = lessons.filter((lesson) => lesson.completed).length;
  const pct = Math.round((done / Math.max(1, lessons.length)) * 100);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-line bg-white p-5">
        <h2 className="text-sm font-semibold text-ink">Your progress in this topic</h2>
        <p className="mt-1 text-xs text-muted">
          {done}/{lessons.length} lessons · {pct}%
        </p>
        <div className="mt-3">
          <ProgressBar value={pct} label="Topic progress" />
        </div>
      </div>
    </div>
  );
}
