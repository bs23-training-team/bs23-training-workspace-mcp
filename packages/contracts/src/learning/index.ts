// Owner: E05. Types shared by apps/api and apps/web for the learning module.
// Already re-exported from src/index.ts: do not edit that file.
//
// These describe the learning roadmap routes that are built on develop. Timestamps are ISO strings.
// A route answers an error with an HTTP status and a JSON message (401 no token, 403 wrong role,
// not your course, or not assigned to it).

// ---------- Topic state ----------

/**
 * The state of one topic for one learner.
 *
 * MASTERED is set by the learning module when the learner completes the last lesson of the topic. A PM reversing the topic's
 * XP does not change it. SELF_DONE and SKIPPED stay in the data, but nothing sets them any more.
 */
export const TOPIC_STATES = ['NOT_STARTED', 'SELF_DONE', 'SKIPPED', 'MASTERED'] as const;
export type TopicState = (typeof TOPIC_STATES)[number];

/** The kinds of completion the roadmap records. */
export const COMPLETION_EVENT_TYPES = [
    'LESSON_COMPLETED',
    'TOPIC_SELF_DONE',
    'TOPIC_SKIPPED',
    'TOPIC_MASTERED',
] as const;
export type CompletionEventType = (typeof COMPLETION_EVENT_TYPES)[number];

// ---------- Roadmap ----------

/** One lesson of a topic, as the roadmap shows it. */
export interface RoadmapLesson {
    id: string;
    title: string;
    order: number;
    videoUrl: string | null;
    filePath: string;
    codeExamples: unknown;
    references: unknown;
    /** true when the learner has completed this lesson. */
    completed: boolean;
    /** When the learner completed it, as an ISO string. null when not completed. */
    completedAt: string | null;
}

/** One topic (a module of the course) of the roadmap, as the learner sees it. */
export interface RoadmapTopic {
    id: string;
    title: string;
    description: string | null;
    order: number;
    /** The state of this topic for the learner. NOT_STARTED when nothing was recorded yet. */
    state: TopicState;
    /** The lessons of this topic, in order. */
    lessons: RoadmapLesson[];
    /** The topics that must be done before this one, as their ids. */
    prerequisiteIds: string[];
    /** true when every lesson of this topic is completed. */
    completed: boolean;
    /**
     * true while the learner may not open this topic. The first topic is always open; topic N opens when every lesson of topic N-1
     * is complete. The API refuses a locked topic with 403 ("Finish the previous module to unlock this one.").
     */
    locked: boolean;
}

/** The progress of one course for one learner. */
export interface CourseProgress {
    /** How much of the course content is done, 0-100. */
    contentPct: number;
    /** How much of the course is mastered, 0-100: the share of its modules with every lesson completed. */
    masteryPct: number;
    /** The number of lessons that are done. */
    done: number;
    /** The number of lessons in the course. */
    total: number;
    /** The number of topics that are mastered. */
    mastered: number;
    /** The number of topics in the course. */
    topics: number;
}

/**
 * Where the one final assessment of a course stands for a learner. LOCKED: lessons are still open. PREPARING: every lesson is done and
 * an agent is still writing the questions. READY: it can be taken. IN_PROGRESS: started. SUBMITTED: handed in, the report is not
 * written yet. REPORTED: the score is in.
 */
export type CourseFinalAssessmentState = 'LOCKED' | 'PREPARING' | 'READY' | 'IN_PROGRESS' | 'SUBMITTED' | 'REPORTED';

export interface CourseFinalAssessmentView {
    state: CourseFinalAssessmentState;
    /** The FinalAssessment to open (Progress Check pages). null while it does not exist. */
    assessmentId: string | null;
    /** The score, 0-100. Only when REPORTED. A score only: the PM decides what it means. */
    score: number | null;
}

/** For the PM's course page: how the course's final assessment is coming. Counts only, never a question or an answer. */
/** GET /courses/:id/delete-impact: what deleting the course removes, in numbers (PM only). */
export interface CourseDeleteImpact {
  assignees: number;
  traineesStarted: number;
  finalAssessmentAttempts: number;
}

export interface PmCourseFinalAssessment {
    /** WRITING: an agent has the task. READY: the set is saved. FAILED: the last task failed or was cancelled. NONE: nothing was requested. */
    state: 'WRITING' | 'READY' | 'FAILED' | 'NONE';
    questionCount: number | null;
    durationMin: number | null;
}

/** One assigned course of the learner, with its topics. */
export interface RoadmapCourse {
    id: string;
    title: string;
    slug: string;
    track: string | null;
    description: string;
    /** When the course was assigned, as an ISO string. */
    assignedAt: string;
    /** The due date of the assignment, as "YYYY-MM-DD". null when there is none. */
    dueDate: string | null;
    topics: RoadmapTopic[];
    progress: CourseProgress;
    finalAssessment: CourseFinalAssessmentView;
}

/** Every course a learner is assigned, with the progress of each. Read by the trainee dashboard, the user summary and the PM learner roadmap. */
export interface LearnerRoadmap {
    courses: RoadmapCourse[];
    /** The progress over every assigned course. */
    overall: {
        contentPct: number;
        masteryPct: number;
    };
}

// ---------- Lesson progress ----------

/** Answer of POST /learning/lessons/:lessonId/complete. */
export interface LessonCompletionResult {
    lessonId: string;
    /** The module the lesson belongs to. */
    moduleId: string;
    /** true when this call is the one that completed the lesson, false when it was already done. */
    completed: boolean;
    /** When the lesson was completed, as an ISO string. */
    completedAt: string;
    /** When the video of the lesson was finished, as an ISO string. null when it was not part of this call. */
    videoCompletedAt: string | null;
}
