"use client";

// The learner screens of the learning roadmap, connected to the API.
//
// The shapes are the contract types of @bs23/contracts, so the screen shows exactly what the API
// answered. No business rule lives here: the API decides what a learner may do (the web may not set
// MASTERED, may not touch a course that is not assigned to them) and the screen shows the answer.
//
// The PM read-only preview keeps using the mock-backed views in ./learning, so nothing there changes.

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, Award, CheckCircle2, Circle, Lock, PlayCircle, SkipForward, Video } from "lucide-react";
import type { RoadmapCourse, RoadmapLesson, RoadmapTopic, TopicState } from "@bs23/contracts";
import { completeLesson, setTopicState } from "../api";
import { finalAssessmentStep } from "@/features/course-roadmap/lock-hint";
import { lessonReferences, safeLinkUrl } from "../safe-url";
import { Alert, Badge, Button, Card, EmptyState, ProgressBar } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

const STATE_LABEL = {
  NOT_STARTED: "Not started",
  SELF_DONE: "Self-marked done",
  SKIPPED: "Skipped",
  MASTERED: "Verified mastery",
} as const;

/** The state a learner may ask for. MASTERED is not in it: the PM sets that one (FR-ASM-06). */
type LearnerSettableState = Exclude<TopicState, "MASTERED">;

const stateTone = (state: TopicState) =>
  state === "MASTERED" ? "green" : state === "SELF_DONE" ? "blue" : "gray";

export function LearnerBackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
      <ArrowLeft className="h-4 w-4" aria-hidden /> {label}
    </Link>
  );
}

/**
 * The topic graph of one course, with the learner's own state on every topic.
 *
 * The graph itself is the same for everyone on a course; the states and the progress are personal.
 * The buttons ask the API for a change and show what the API answers.
 */
export function LearnerCourseRoadmap({
  course,
  onChanged,
}: {
  course: RoadmapCourse;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const finalStep = finalAssessmentStep(course.finalAssessment);

  const change = async (moduleId: string, state: LearnerSettableState) => {
    setBusy(moduleId);
    setError("");
    const result = await setTopicState(moduleId, state);
    setBusy("");
    if (!result.ok) return setError(result.error);
    toast(`Topic marked ${STATE_LABEL[result.data!.state].toLowerCase()}.`);
    onChanged();
  };

  return (
    <div>
      {error && (
        <div className="mb-4">
          <Alert tone="red">{error}</Alert>
        </div>
      )}
      <ol className="relative space-y-4 border-l-2 border-dashed border-brand-200 pl-6">
        {course.topics.map((topic) => {
          const state = topic.state;
          const done = topic.lessons.filter((lesson) => lesson.completed).length;
          const pct = Math.round((done / Math.max(1, topic.lessons.length)) * 100);
          const prereqNames = topic.prerequisiteIds
            .map((id) => course.topics.find((t) => t.id === id)?.title)
            .filter(Boolean);
          const Icon = topic.locked ? Lock : state === "MASTERED" ? Award : state === "SELF_DONE" ? CheckCircle2 : state === "SKIPPED" ? SkipForward : Circle;
          const previous = course.topics.find((t) => t.order === topic.order - 1) ?? course.topics[course.topics.indexOf(topic) - 1];
          if (topic.locked) {
            return (
              <li key={topic.id} className="relative">
                <span className="absolute -left-[37px] top-4 flex h-6 w-6 items-center justify-center rounded-full border-2 border-slate-300 bg-white text-slate-500">
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                </span>
                <div className="rounded-xl border border-line bg-slate-50 p-4 opacity-80" aria-disabled>
                  <p className="text-xs text-muted">Topic {topic.order}</p>
                  <p className="font-semibold">{topic.title}</p>
                  <p className="mt-1 flex items-center gap-1 text-xs text-muted">
                    <Lock className="h-3 w-3" aria-hidden />
                    {previous ? `Finish ${previous.title} to unlock` : "Finish the previous module to unlock"}
                  </p>
                </div>
              </li>
            );
          }
          return (
            <li key={topic.id} className="relative">
              <span
                className={cn(
                  "absolute -left-[37px] top-4 flex h-6 w-6 items-center justify-center rounded-full border-2 bg-white",
                  state === "MASTERED" ? "border-emerald-500 text-emerald-600" : "border-brand-300 text-brand-600",
                )}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
              </span>
              <div className="rounded-xl border border-line bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs text-muted">Topic {topic.order}</p>
                    <Link href={`/trainee/roadmap/${course.id}/${topic.id}`} className="font-semibold hover:text-brand-700">
                      {topic.title}
                    </Link>
                    {prereqNames.length > 0 && <p className="mt-0.5 text-xs text-muted">Requires: {prereqNames.join(", ")}</p>}
                  </div>
                  <Badge tone={stateTone(state)}>{STATE_LABEL[state]}</Badge>
                </div>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {topic.lessons.map((lesson) => (
                    <li key={lesson.id}>
                      <Link
                        href={`/trainee/roadmap/${course.id}/${topic.id}/${lesson.id}`}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs",
                          lesson.completed ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-line hover:bg-slate-50",
                        )}
                      >
                        {lesson.completed && <CheckCircle2 className="h-3 w-3" aria-hidden />}
                        {lesson.title}
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <div className="w-40 text-xs text-muted">
                    Content {pct}%
                    <ProgressBar value={pct} label={`${topic.title} content`} />
                  </div>
                  {state !== "MASTERED" && (
                    <div className="flex gap-2">
                      {state !== "SELF_DONE" && (
                        <Button size="sm" variant="secondary" loading={busy === topic.id} onClick={() => change(topic.id, "SELF_DONE")}>
                          Self-mark done
                        </Button>
                      )}
                      {state !== "SKIPPED" && (
                        <Button size="sm" variant="ghost" loading={busy === topic.id} onClick={() => change(topic.id, "SKIPPED")}>
                          Skip
                        </Button>
                      )}
                      {state !== "NOT_STARTED" && (
                        <Button size="sm" variant="ghost" loading={busy === topic.id} onClick={() => change(topic.id, "NOT_STARTED")}>
                          Reset
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
        <li className="relative">
          <span className="absolute -left-[37px] top-4 flex h-6 w-6 items-center justify-center rounded-full border-2 border-slate-300 bg-white text-slate-500">
            {finalStep.locked ? <Lock className="h-3.5 w-3.5" aria-hidden /> : <Award className="h-3.5 w-3.5" aria-hidden />}
          </span>
          {finalStep.href ? (
            <Link href={finalStep.href} className="block rounded-xl border border-line bg-white p-4 hover:bg-slate-50">
              <p className="font-semibold">Final assessment</p>
              <p className="mt-1 text-xs text-brand-600">{finalStep.hint}</p>
            </Link>
          ) : (
            <div className="rounded-xl border border-line bg-slate-50 p-4" aria-disabled={finalStep.locked}>
              <p className="font-semibold">Final assessment</p>
              <p className="mt-1 text-xs text-muted">{finalStep.hint}</p>
            </div>
          )}
        </li>
      </ol>
    </div>
  );
}

/** One course of the learner, with the graph and the two progress numbers. */
export function LearnerCourseView({ course, onChanged }: { course: RoadmapCourse; onChanged: () => void }) {
  return (
    <div>
      <LearnerBackLink href="/trainee/roadmap" label="Learning Roadmap" />
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold">{course.title}</h1>
            {course.track && <Badge tone="blue">{course.track}</Badge>}
          </div>
          <p className="mt-1 max-w-2xl text-sm text-muted">{course.description}</p>
        </div>
        <div className="grid w-full max-w-sm grid-cols-2 gap-4 text-xs text-muted">
          <div>
            Content completion {course.progress.contentPct}%
            <ProgressBar value={course.progress.contentPct} label="Content completion" />
          </div>
          <div>
            Verified mastery {course.progress.masteryPct}%
            <ProgressBar value={course.progress.masteryPct} tone="green" label="Verified mastery" />
          </div>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <LearnerCourseRoadmap course={course} onChanged={onChanged} />
        </div>
        <div className="space-y-6">
          <Card title="Your progress">
            <p className="mb-2 text-sm">
              {course.progress.done}/{course.progress.total} lessons · {course.progress.mastered}/{course.progress.topics} topics mastered
            </p>
            <ProgressBar value={course.progress.contentPct} label="Content completion" />
          </Card>
          <Alert tone="blue">Self-marked done and skipped topics never count as verified mastery or XP. A topic is mastered only when your PM marks it mastered while finalising an assessment.</Alert>
        </div>
      </div>
    </div>
  );
}

/** One topic of a course, with its lessons and the learner's own state on it. */
export function LearnerTopicView({
  course,
  topic,
  onChanged,
}: {
  course: RoadmapCourse;
  topic: RoadmapTopic;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const change = async (state: LearnerSettableState) => {
    setBusy(true);
    setError("");
    const result = await setTopicState(topic.id, state);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    toast(`Topic marked ${STATE_LABEL[result.data!.state].toLowerCase()}.`);
    onChanged();
  };

  const done = topic.lessons.filter((lesson) => lesson.completed).length;
  const pct = Math.round((done / Math.max(1, topic.lessons.length)) * 100);
  const prereqNames = topic.prerequisiteIds
    .map((id) => course.topics.find((t) => t.id === id)?.title)
    .filter(Boolean);

  return (
    <div>
      <LearnerBackLink href={`/trainee/roadmap/${course.id}`} label={course.title} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{topic.title}</h1>
          <p className="mt-1 text-sm text-muted">Topic {topic.order}</p>
          {topic.description && <p className="mt-1 max-w-2xl text-sm text-muted">{topic.description}</p>}
        </div>
        <Badge tone={stateTone(topic.state)}>{STATE_LABEL[topic.state]}</Badge>
      </div>

      {error && (
        <div className="mt-4">
          <Alert tone="red">{error}</Alert>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Lessons">
            <ul className="divide-y divide-line">
              {topic.lessons.map((lesson) => (
                <li key={lesson.id} className="flex items-center justify-between py-3">
                  <Link href={`/trainee/roadmap/${course.id}/${topic.id}/${lesson.id}`} className="flex items-center gap-2 font-medium hover:text-brand-700">
                    {lesson.completed ? <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="Completed" /> : <PlayCircle className="h-4 w-4 text-muted" aria-hidden />}
                    {lesson.title}
                  </Link>
                  <span className="text-xs text-muted">{lesson.completed ? "Completed" : "Not completed"}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Progress">
            <p className="mb-2 text-sm">
              {done}/{topic.lessons.length} lessons · {pct}%
            </p>
            <ProgressBar value={pct} label="Topic progress" />
          </Card>
          <Card title="Mark this topic">
            {topic.state === "MASTERED" ? (
              <p className="text-sm text-muted">This topic is verified as mastered. It cannot be changed.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {topic.state !== "SELF_DONE" && (
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => change("SELF_DONE")}>
                    Self-mark done
                  </Button>
                )}
                {topic.state !== "SKIPPED" && (
                  <Button size="sm" variant="ghost" loading={busy} onClick={() => change("SKIPPED")}>
                    Skip
                  </Button>
                )}
                {topic.state !== "NOT_STARTED" && (
                  <Button size="sm" variant="ghost" loading={busy} onClick={() => change("NOT_STARTED")}>
                    Reset
                  </Button>
                )}
              </div>
            )}
          </Card>
          {prereqNames.length > 0 && (
            <Card title="Prerequisites">
              <ul className="space-y-1 text-sm">
                {prereqNames.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

/** One lesson of a course, with the actions the learner may take on it. */
export function LearnerLessonView({
  course,
  lesson,
  onChanged,
}: {
  course: RoadmapCourse;
  lesson: RoadmapLesson & { moduleId: string };
  onChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const topic = course.topics.find((t) => t.id === lesson.moduleId);
  const idx = topic ? topic.lessons.findIndex((l) => l.id === lesson.id) : -1;
  const next = topic && idx >= 0 ? topic.lessons[idx + 1] : undefined;

  const complete = async (videoCompleted: boolean) => {
    setBusy(true);
    setError("");
    const result = await completeLesson(lesson.id, videoCompleted);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    toast(result.data!.completed ? "Lesson completed." : "This lesson was already completed.");
    onChanged();
  };

  // The references and the video are text the API served, so they are checked before they become
  // links: only an http or https URL may be clicked. See ../safe-url.
  const references = lessonReferences(lesson.references);
  const videoUrl = safeLinkUrl(lesson.videoUrl);

  return (
    <div className="mx-auto max-w-3xl">
      <LearnerBackLink href={`/trainee/roadmap/${course.id}/${lesson.moduleId}`} label={topic?.title ?? "Topic"} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{lesson.title}</h1>
          <p className="mt-1 text-xs text-muted">{course.title}</p>
        </div>
        {lesson.completed && <Badge tone="green">Completed</Badge>}
      </div>

      {error && (
        <div className="mt-4">
          <Alert tone="red">{error}</Alert>
        </div>
      )}

      <div className="mt-6 space-y-5">
        {lesson.videoUrl && (
          <Card title="Video">
            <p className="flex items-center gap-2 text-sm text-muted">
              <Video className="h-4 w-4" aria-hidden />
              {videoUrl ? (
                <a href={videoUrl} target="_blank" rel="noreferrer" className="text-brand-600 underline">
                  Open the video
                </a>
              ) : (
                // A video URL that may not be linked is shown as text, not as a link.
                <span className="break-all">Open the video</span>
              )}
            </p>
          </Card>
        )}
        <Card title="Lesson file" description={lesson.filePath}>
          <p className="text-sm text-muted">The lesson content is stored in the course files.</p>
        </Card>
        {references.length > 0 && (
          <Card title="References">
            <ul className="space-y-1 text-sm">
              {references.map((reference) => (
                <li key={reference.text}>
                  {reference.href ? (
                    <a href={reference.href} target="_blank" rel="noreferrer" className="text-brand-600 underline">
                      {reference.text}
                    </a>
                  ) : (
                    // A reference that may not be linked is shown as text, so the learner still
                    // sees what the lesson points at.
                    <span className="break-all">{reference.text}</span>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {!lesson.completed ? (
            <>
              <Button loading={busy} onClick={() => complete(false)}>
                Mark lesson complete
              </Button>
              {lesson.videoUrl && (
                <Button variant="secondary" loading={busy} onClick={() => complete(true)}>
                  Mark video watched and complete
                </Button>
              )}
            </>
          ) : (
            lesson.videoUrl && (
              <Button variant="secondary" loading={busy} onClick={() => complete(true)}>
                Mark video watched
              </Button>
            )
          )}
          {next && (
            <Link href={`/trainee/roadmap/${course.id}/${lesson.moduleId}/${next.id}`} className="inline-flex h-10 items-center rounded-lg border border-line bg-white px-4 text-sm font-medium">
              Next lesson
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

/** Shown when the learner has no course at all. */
export function LearnerRoadmapEmpty() {
  return (
    <EmptyState
      title="No courses assigned yet"
      description="Courses appear here once your PM assigns them. Your progress on each course is shown with its topics and lessons."
    />
  );
}

/** Shown when a course is not assigned to this learner. */
export function LearnerNotAssigned() {
  return <EmptyState title="This course is not assigned to you" description="Ask your PM to assign it, then open it again." />;
}
