// Public surface of the course-roadmap feature: what pages and other features may import.
//
// The same components and views serve the PM (/pm/courses) and the trainee (/trainee/roadmap). They take
// a `basePath` (where the links point) and a `mode` ("pm" | "user"), which decides which controls show.

export { CourseCard } from "./components/CourseCard";
export { CourseRoadmapView } from "./components/CourseRoadmapView";
export { LessonView } from "./components/LessonView";
export { ModuleView } from "./components/ModuleView";
export {
  fetchCourse,
  fetchCourseDraft,
  fetchCourses,
  fetchMyAssignedCourseIds,
  generateCourse,
} from "./api";
export { COURSE_POLL_MS, draftNotice, draftStage, isDraftStart, type CourseDraftState } from "./generate-progress";
export { errorMessage } from "./errors";
export type { Course, CourseWithModules } from "./types";
