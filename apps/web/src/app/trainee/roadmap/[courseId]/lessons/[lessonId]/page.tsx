"use client";

import { useParams } from "next/navigation";
import { EmptyState, Loading } from "@/components/ui/ui";
import { LessonView } from "@/features/course-roadmap";
import { LearnerLessonActions } from "@/features/learning";
import { useAssignedCourse } from "../../useAssignedCourse";

export default function TraineeLessonPage() {
  const params = useParams<{ courseId: string; lessonId: string }>();
  const { courseId, lessonId } = params;

  const { assigned, loading } = useAssignedCourse(courseId);

  if (loading) return <Loading label="Loading the lesson…" />;

  if (!assigned) {
    return (
      <EmptyState
        title="Not assigned to you"
        description="This course has not been assigned to you. Ask your PM to assign it, then open it again."
      />
    );
  }

  // The lesson content is the course module's (the roadmap renders the markdown and the references). The
  // "Mark as done" button is the learning module's, and it lives in the learning module's own feature folder: this route only
  // mounts it under the lesson.
  return (
    <>
      <LessonView courseId={courseId} lessonId={lessonId} basePath="/trainee/roadmap" mode="user" />
      <div className="mx-auto mt-8 max-w-3xl space-y-8">
        <LearnerLessonActions courseId={courseId} lessonId={lessonId} />
      </div>
    </>
  );
}
