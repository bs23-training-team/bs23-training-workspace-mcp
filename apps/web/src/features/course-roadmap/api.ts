import type {
  AssignSuggestedCourseRequest,
  CourseDeleteImpact,
  DismissSuggestedCourseResponse,
  AssignSuggestedCourseResponse,
  PmCourseFinalAssessment,
  SuggestedCoursesResponse,
} from "@bs23/contracts";
import { request } from "@/lib/api-client";
import type { CourseDraftListItem, CourseDraftState, DraftStart } from "./generate-progress";
import type { Course, CourseWithModules, Lesson } from "./types";

/** GET /courses - the PM's courses, newest first. The workspace comes from the signed-in user. */
export async function fetchCourses(): Promise<Course[]> {
  return request<Course[]>("/courses");
}

/** GET /courses/:id - the course with its modules (ordered) and their lessons. */
/** The PM's view of the course's final assessment: the state and the counts, never a question. */
export async function fetchPmFinalAssessment(courseId: string): Promise<PmCourseFinalAssessment> {
  return request<PmCourseFinalAssessment>(`/courses/${encodeURIComponent(courseId)}/final-assessment`);
}

export async function fetchCourse(courseId: string): Promise<CourseWithModules> {
  return request<CourseWithModules>(`/courses/${encodeURIComponent(courseId)}`);
}

/** GET /courses/lessons/:lessonId - the lesson with its markdown content. */
export async function fetchLesson(lessonId: string): Promise<Lesson> {
  return request<Lesson>(`/courses/lessons/${encodeURIComponent(lessonId)}`);
}

/**
 * POST /courses/generate - asks the AI agent to write the whole course (outline, lessons, references, videos).
 * It answers at once: a draft to follow with fetchCourseDraft, or the course itself when one with the title already exists.
 *
 * The workspace is NOT sent: the API takes it from the signed-in PM.
 */
export async function generateCourse(title: string): Promise<CourseWithModules | DraftStart> {
  return request<CourseWithModules | DraftStart>("/courses/generate", {
    method: "POST",
    body: { title },
  });
}

/** GET /courses/drafts/:id - how far an AI course is: the status, the lessons ready out of the total, the course id once DONE. */
export async function fetchCourseDraft(draftId: string): Promise<CourseDraftState> {
  return request<CourseDraftState>(`/courses/drafts/${encodeURIComponent(draftId)}`);
}

/** GET /courses/drafts - the AI courses that are still being written (not DONE), newest first, at most 20. It only reads. */
export async function fetchCourseDrafts(): Promise<CourseDraftListItem[]> {
  return request<CourseDraftListItem[]>("/courses/drafts");
}

/** One trainee a course is assigned to. */
export type CourseAssignee = {
  userId: string;
  name: string;
  assignedAt: string;
  dueDate: string | null;
};

/** GET /courses/:id/assignments - the trainees the course is assigned to. */
export async function fetchCourseAssignees(courseId: string): Promise<CourseAssignee[]> {
  return request<CourseAssignee[]>(`/courses/${encodeURIComponent(courseId)}/assignments`);
}

/** POST /courses/:id/assignments - assigns the course to a trainee. */
export async function assignCourseToUser(courseId: string, userId: string): Promise<void> {
  await request(`/courses/${encodeURIComponent(courseId)}/assignments`, {
    method: "POST",
    body: { userId },
  });
}

/** DELETE /courses/:id/assignments/:userId - removes the assignment of the course to a trainee. */
export async function unassignCourseFromUser(courseId: string, userId: string): Promise<void> {
  await request(`/courses/${encodeURIComponent(courseId)}/assignments/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}

/** GET /courses/assigned/ids - the ids of the courses assigned to the signed-in trainee. */
export async function fetchMyAssignedCourseIds(): Promise<string[]> {
  return request<string[]>("/courses/assigned/ids");
}

/** GET /assessment/suggestions - one item per suggested course, grouped across trainees. PM only; the workspace comes from the signed-in PM. */
export async function fetchSuggestedCourses(): Promise<SuggestedCoursesResponse> {
  return request<SuggestedCoursesResponse>("/assessment/suggestions");
}

/** POST /assessment/suggestions/assign - assigns the course to the chosen trainees in one go. Safe to repeat. */
export async function assignSuggestedCourse(body: AssignSuggestedCourseRequest): Promise<AssignSuggestedCourseResponse> {
  return request<AssignSuggestedCourseResponse>("/assessment/suggestions/assign", { method: "POST", body });
}

/** POST /assessment/suggestions/dismiss - takes one suggested course (by its key) off the board. */
export async function dismissSuggestedCourse(key: string): Promise<DismissSuggestedCourseResponse> {
  return request<DismissSuggestedCourseResponse>("/assessment/suggestions/dismiss", { method: "POST", body: { key } });
}

/** GET /courses/:id/delete-impact - what deleting the course removes, in numbers. */
export async function fetchCourseDeleteImpact(courseId: string): Promise<CourseDeleteImpact> {
  return request<CourseDeleteImpact>(`/courses/${encodeURIComponent(courseId)}/delete-impact`);
}

/** DELETE /courses/:id - deletes the course with its progress and final assessment results. */
export async function deleteCourse(courseId: string): Promise<void> {
  await request(`/courses/${encodeURIComponent(courseId)}`, { method: "DELETE" });
}
