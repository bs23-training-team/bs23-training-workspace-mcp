// Owner: E03. Types shared by apps/api and apps/web for the assessment module.
// Already re-exported from src/index.ts: do not edit that file.

/**
 * The answer to POST /assessment/intakes/:id/question-set.
 * READY: the questions are saved. PREPARING: a Claude agent has not saved them yet (the page asks again later).
 * WAITING_FOR_PM: the AI task FAILED or was cancelled; a PM must retry it.
 */
export type QuestionSetStatusResponse =
  | { status: 'READY'; questionCount: number }
  | { status: 'PREPARING' }
  | { status: 'WAITING_FOR_PM' };

/**
 * Where one step of the results stands (grading, skill analysis, course suggestions). No AI runs in the request.
 * READY: the result is saved. PREPARING: a Claude agent has not saved it yet (the page asks again later).
 * WAITING_FOR_PM: the AI task FAILED or was cancelled; a PM must retry it.
 */
export type ResultState = 'READY' | 'PREPARING' | 'WAITING_FOR_PM';

/** The answer to POST /assessment/intakes/:id/grade, /skill-analysis and /recommendations. `data` is the same body the matching GET returns. */
export type ResultStateResponse<T> = { status: 'READY'; data: T } | { status: 'PREPARING' } | { status: 'WAITING_FOR_PM' };

/**
 * Where one trainee stands in the Skill Assessment, worked out on the server from the latest ExpertiseVersion (GET /assessment/overview).
 * The real order is: the trainee sends About you (WAITING_FOR_PM_CONFIG), the PM sets time and marks, which queues the question task
 * (WAITING_FOR_QUESTIONS), the agent saves the questions (READY_TO_START), the trainee starts (IN_PROGRESS) and hands in
 * (SUBMITTED_WAITING_FOR_GRADING), grading is saved (GRADED_WAITING_FOR_SUGGESTIONS) and the course suggestions are done (COMPLETE).
 */
export type AssessmentStage =
  | 'NO_ASSESSMENT'
  | 'WAITING_FOR_PM_CONFIG'
  | 'WAITING_FOR_QUESTIONS'
  | 'READY_TO_START'
  | 'IN_PROGRESS'
  | 'SUBMITTED_WAITING_FOR_GRADING'
  | 'GRADED_WAITING_FOR_SUGGESTIONS'
  | 'COMPLETE';

/**
 * For a stage that waits on an AI task (questions, grading, course suggestions): PREPARING when the task is open or none failed,
 * WAITING_FOR_PM when the latest task FAILED or was cancelled and a PM must retry it. null in every other stage.
 */
export type AssessmentTaskState = 'PREPARING' | 'WAITING_FOR_PM';

/**
 * Why the course suggestions of one assessment are what they are (the recommendations answers carry it as `suggestionsReason`).
 * NONE_NEEDED_ALL_SKILLS_AT_OR_ABOVE_80 and NO_TOPIC_ON_QUESTIONS: the list is final and empty. WAITING_FOR_AGENT and WAITING_FOR_PM:
 * the COURSE_SUGGESTIONS task is open, or failed. READY: the suggestions are saved.
 */
export type SuggestionsReason =
  | 'NONE_NEEDED_ALL_SKILLS_AT_OR_ABOVE_80'
  | 'NO_TOPIC_ON_QUESTIONS'
  | 'WAITING_FOR_AGENT'
  | 'WAITING_FOR_PM'
  | 'READY';

/**
 * A signal for the PM to look closer, never a verdict. CLEAR: no browser event was recorded. REVIEW: some were. HIGH: a paste into a
 * written answer, or many times away from the assessment tab. The browser cannot see another device.
 */
export type IntegrityLevel = 'CLEAR' | 'REVIEW' | 'HIGH';

/** How many browser events of each rule were recorded while the attempt was in progress. */
export type IntegrityCounts = { AWAY: number; QUESTION_COPY: number; ANSWER_PASTE: number };

export type AssessmentIntegrity = { level: IntegrityLevel; counts: IntegrityCounts };

/** One trainee in the PM tracker. Everything except userId, name and stage is null while the step has not happened. */
export type AssessmentOverviewRow = {
  userId: string;
  name: string;
  versionId: string | null;
  version: number | null;
  stage: AssessmentStage;
  taskState: AssessmentTaskState | null;
  questionsGeneratedAt: string | null;
  startedAt: string | null;
  submittedAt: string | null;
  marksObtained: number | null;
  totalMarks: number | null;
  integrity: AssessmentIntegrity | null;
  durationMin: number | null;
};

/** The answer to GET /assessment/overview. `total` counts the rows that match the filters; `capped` is true when more trainees exist than the server reads. */
export type AssessmentOverview = {
  items: AssessmentOverviewRow[];
  page: number;
  pageSize: number;
  total: number;
  capped: boolean;
};

/**
 * Where one suggested course stands on the PM's Learning Roadmap (GET /assessment/suggestions), worked out on the server, never stored.
 * PROPOSAL: no course and no open draft with that title. WRITING: an open draft (the final assessment counts as writing).
 * READY: a course exists and at least one trainee is not assigned yet. ASSIGNED: a course exists and every trainee is assigned.
 */
export type SuggestedCourseState = 'PROPOSAL' | 'WRITING' | 'READY' | 'ASSIGNED';

export type SuggestedCoursePriority = 'HIGH' | 'MEDIUM' | 'LOW';

export type SuggestedCourseTrainee = { userId: string; name: string; assigned: boolean };

/** One suggested course: every trainee whose suggestion has the same title (case, spacing and Unicode form ignored). */
export type SuggestedCourse = {
  key: string;
  title: string;
  skill: string;
  /** The highest priority among the trainees. */
  priority: SuggestedCoursePriority;
  trainees: SuggestedCourseTrainee[];
  state: SuggestedCourseState;
  /** False while the course has no final assessment: the assign endpoint would refuse it, so the page shows no Assign button. */
  canAssign: boolean;
  courseId?: string;
  draftId?: string;
  progress?: { lessonsReady: number; lessonsTotal: number; draftStatus: 'OUTLINING' | 'WRITING' | 'ASSEMBLING' | 'WRITING_ASSESSMENT' };
};

export type SuggestedCoursesResponse = { items: SuggestedCourse[] };

/** The body of POST /assessment/suggestions/assign. `dueDate` is YYYY-MM-DD and optional. */
export type AssignSuggestedCourseRequest = { courseId: string; userIds: string[]; dueDate?: string };

/** `skipped` counts trainees who were already assigned when the request was read; it is approximate when two assigns race. */
export type AssignSuggestedCourseResponse = { assigned: number; skipped: number };
export type DismissSuggestedCourseRequest = { key: string };
export type DismissSuggestedCourseResponse = { dismissed: number };

/** The Skill Assessment time a PM can set, in whole minutes. The only upper bound is the database integer (a 4-byte INTEGER). */
export const ASSESSMENT_MINUTES_MIN = 1;
export const ASSESSMENT_MINUTES_MAX = 2147483647;

/** True for a whole number of minutes in range. Rejects 0, negatives, fractions, NaN, Infinity, strings and anything above the maximum. */
export function isAssessmentMinutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= ASSESSMENT_MINUTES_MIN && value <= ASSESSMENT_MINUTES_MAX;
}

/** The message every entry point gives for a bad time. */
export const ASSESSMENT_MINUTES_MESSAGE = 'Time must be a whole number of minutes, 1 or more.';
