"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { CourseDeleteImpact } from "@bs23/contracts";
import { Dialog } from "@/components/ui/dialog";
import { Alert, Button, Field, Input, Loading } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { deleteCourse, fetchCourseDeleteImpact } from "../api";
import { canDeleteCourse, impactSentence } from "../delete-course";
import { errorMessage } from "../errors";

/**
 * The PM's "Delete course" dialog. It reads what the delete removes, says it in words, says it cannot be
 * undone, and turns the red Delete button on only after the PM has typed the course title exactly.
 */
export function DeleteCourseDialog({ courseId, title, open, onClose }: { courseId: string; title: string; open: boolean; onClose: () => void }) {
  // Mounted only while open, so every opening starts clean: nothing typed, the numbers read again.
  return open ? <OpenDeleteDialog courseId={courseId} title={title} onClose={onClose} /> : null;
}

function OpenDeleteDialog({ courseId, title, onClose }: { courseId: string; title: string; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [impact, setImpact] = useState<CourseDeleteImpact | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    fetchCourseDeleteImpact(courseId).then(
      (value) => current && setImpact(value),
      (e: unknown) => current && setLoadError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
  }, [courseId]);

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      await deleteCourse(courseId);
      toast("The course was deleted.");
      onClose();
      router.push("/pm/courses");
    } catch (e) {
      setError(errorMessage(e));
      setDeleting(false);
    }
  }

  return (
    <Dialog
      open
      onClose={deleting ? () => undefined : onClose}
      title="Delete this course?"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button variant="danger" onClick={remove} loading={deleting} disabled={!impact || !canDeleteCourse(title, typed)}>
            Delete course
          </Button>
        </>
      }
    >
      <p className="text-sm text-ink">
        You are about to delete <strong>{title}</strong>.
      </p>
      {loadError ? (
        <Alert tone="red">{loadError}</Alert>
      ) : impact ? (
        <Alert tone="amber" title="This cannot be undone">
          {impactSentence(impact)} Trainees&apos; progress and final assessment results for this course are deleted too, together with the
          lessons and the AI task history of the course. XP and badges already earned stay.
        </Alert>
      ) : (
        <Loading label="Checking what the course holds" />
      )}
      <Field label="Type the course title to confirm" htmlFor="delete-course-title">
        <Input id="delete-course-title" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" placeholder={title} />
      </Field>
      {error && <Alert tone="red">{error}</Alert>}
    </Dialog>
  );
}
