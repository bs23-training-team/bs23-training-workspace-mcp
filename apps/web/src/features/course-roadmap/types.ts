import type { CourseFinalAssessmentView } from "@bs23/contracts";

// The shapes the course API returns (apps/api/src/modules/course).
// Kept here so no page has to guess and no `any` is needed.

/** A course as `GET /courses` returns it (no modules). */
export type Course = {
  id: string;
  workspaceId: string;
  title: string;
  slug: string;
  track: string | null;
  description: string;
  targetSkills: string[];
  isApproved: boolean;
  createdAt: string;
  updatedAt: string;
  /**
   * The number of trainees the course is assigned to. The course list sends it; a course read
   * one by one (`GET /courses/:id`) does not, so it is optional here.
   */
  assigneeCount?: number;
  /** Minutes of the final assessment once an agent has written it; null until then. A course cannot be assigned before. */
  finalAssessmentDurationMin?: number | null;
};

/** A lesson row as `GET /courses/:id` returns it: the title and the order, but no content. */
type LessonSummary = {
  id: string;
  title: string;
  order: number;
  createdAt: string;
};

/** A YouTube video. Older rows store a plain URL string, newer ones the whole object. */
export type RawVideo = {
  videoId?: string;
  videoUrl?: string;
  title?: string;
  channel?: string;
  views?: number;
  likes?: number;
};

/** `module.videos` is a JSON column: it can hold objects or plain URL strings. */
export type RawVideos = (RawVideo | string)[] | null | undefined;

/** A module as `GET /courses/:id` returns it. */
type CourseModule = {
  id: string;
  courseId: string;
  title: string;
  description: string | null;
  order: number;
  videos: RawVideos;
  lessons: LessonSummary[];
  createdAt: string;
  updatedAt: string;
  /** Only in a trainee's answer: true while the module is still locked (finish the previous module first). */
  locked?: boolean;
  /** Only in a trainee's answer: true when every lesson of the module is complete. */
  completed?: boolean;
};

/** A course with its modules, as `GET /courses/:id` returns it. */
export type CourseWithModules = Course & {
  modules: CourseModule[];
  /** Only in a trainee's answer: where the course's final assessment stands for this learner. */
  finalAssessment?: CourseFinalAssessmentView;
  /** Only in a trainee's answer: the due date of their assignment as YYYY-MM-DD, or null. A PM's answer never has it. */
  dueDate?: string | null;
};

/** A lesson with its content, as `GET /courses/lessons/:lessonId` returns it. */
export type Lesson = {
  id: string;
  moduleId: string;
  title: string;
  order: number;
  codeExamples: { lang?: string; code?: string }[];
  references: { source: string; url: string }[];
  markdown: string;
  createdAt: string;
  updatedAt: string;
};

/** A video after the API shapes have been normalised for the UI. */
export type Video = {
  videoId: string;
  videoUrl: string;
  title: string;
  channel: string;
  views: number;
};

/**
 * Which side is looking at the course.
 *
 * "pm" is the Program Manager: the PM may generate courses and assign them to people.
 * "user" is a trainee: the same content, read-only, with no PM controls at all.
 */
export type CourseMode = "pm" | "user";
