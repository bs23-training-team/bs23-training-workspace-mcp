// Public surface of the course-roadmap feature: what pages and other features may import.
//
// The same components and views serve the PM (/pm/courses) and the trainee (/trainee/roadmap). They take
// a `basePath` (where the links point) and a `mode` ("pm" | "user"), which decides which controls show.

export { AssignCourseControl } from "./components/AssignCourseControl";
export { CourseCard } from "./components/CourseCard";
export { CourseRoadmapBody, CourseRoadmapView } from "./components/CourseRoadmapView";
export { LessonMarkdown } from "./components/LessonMarkdown";
export { LessonView } from "./components/LessonView";
export { ModuleView } from "./components/ModuleView";
export { RoadmapConnector } from "./components/RoadmapConnector";
export { RoadmapNode } from "./components/RoadmapNode";
export { RoadmapPill } from "./components/RoadmapPill";
export { RoadmapSpine } from "./components/RoadmapSpine";
export { VideoCard } from "./components/VideoCard";

export {
  assignCourseToUser,
  fetchCourse,
  fetchCourseDraft,
  fetchCourseAssignees,
  fetchCourses,
  fetchLesson,
  fetchMyAssignedCourseIds,
  generateCourse,
  unassignCourseFromUser,
  type CourseAssignee,
} from "./api";
export { COURSE_POLL_MS, draftNotice, draftStage, isDraftStart, type CourseDraftState, type DraftStart } from "./generate-progress";
export { fetchAssignableUsers, type AssignableUser } from "./assignees";
export { cachedUsers, lastUsersError, loadUsers, resetAssignableUsers } from "./assignableUsersLoader";
export { errorMessage } from "./errors";
export { useAsyncData } from "./useAsyncData";
export { useAssignableUsers } from "./useAssignableUsers";
export { formatViews, normalizeVideo, normalizeVideos, thumbnailFor } from "./videos";
export type { Course, CourseMode, CourseModule, CourseWithModules, Lesson, LessonSummary, Video } from "./types";
