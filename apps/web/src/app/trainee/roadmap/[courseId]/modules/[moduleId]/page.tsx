"use client";

import { useParams } from "next/navigation";
import { EmptyState, Loading } from "@/components/ui/ui";
import { ModuleView } from "@/features/course-roadmap";
import { LearnerLessonDone, LearnerTopicActions, useCourse } from "@/features/learning";
import { useAssignedCourse } from "../../useAssignedCourse";

export default function TraineeModulePage() {
  const params = useParams<{ courseId: string; moduleId: string }>();
  const { courseId, moduleId } = params;

  const { assigned, loading } = useAssignedCourse(courseId);
  // Which lessons the learner has completed comes from the learning API, not from the course.
  const progress = useCourse(courseId);
  const completedIds = new Set(
    progress.data?.topics.flatMap((m) => m.lessons.filter((l) => l.completed).map((l) => l.id)) ?? [],
  );

  if (loading) return <Loading label="Loading the module…" />;

  if (!assigned) {
    return (
      <EmptyState
        title="Not assigned to you"
        description="This course has not been assigned to you. Ask your PM to assign it, then open it again."
      />
    );
  }

  // The topic and its lessons are the course module's (the roadmap renders them and the recommended videos).
  // The learner's progress through the topic is the learning module's, and it lives in the learning module's own feature folder:
  // this route only mounts it under the topic.
  return (
    <>
      <ModuleView courseId={courseId} moduleId={moduleId} basePath="/trainee/roadmap"
        mode="user"
        lessonAction={(lessonId) =>
          progress.data ? (
            <LearnerLessonDone
              key={lessonId + completedIds.has(lessonId)}
              lessonId={lessonId}
              completed={completedIds.has(lessonId)}
              onChanged={progress.reload}
              compact
            />
          ) : null
        }
      />
      <div className="mx-auto mt-8 max-w-3xl">
        <LearnerTopicActions courseId={courseId} moduleId={moduleId} />
      </div>
    </>
  );
}
