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
 * MASTERED is the fourth value: it is set by the PM when an assessment is finalised (FR-ASM-06),
 * never by the learner. The learner may set the other three.
 */
export const TOPIC_STATES = ['NOT_STARTED', 'SELF_DONE', 'SKIPPED', 'MASTERED'] as const;
export type TopicState = (typeof TOPIC_STATES)[number];

/** The states a learner may set on a topic through the learner endpoints. */
export const LEARNER_SETTABLE_TOPIC_STATES = ['NOT_STARTED', 'SELF_DONE', 'SKIPPED'] as const;
export type LearnerSettableTopicState = (typeof LEARNER_SETTABLE_TOPIC_STATES)[number];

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
    /** How much of the course is verified as mastered, 0-100. Content completion is a different number. */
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

/** Answer of GET /learning/roadmap. */
export interface LearnerRoadmap {
    courses: RoadmapCourse[];
    /** The progress over every assigned course. */
    overall: {
        contentPct: number;
        masteryPct: number;
    };
}

// ---------- Topic state ----------

/** Answer of PUT /learning/topics/:moduleId/state. */
export interface TopicStateResult {
    moduleId: string;
    /** The state after the change. */
    state: TopicState;
    /** When the state was last changed, as an ISO string. */
    updatedAt: string;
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

// ---------- Assignment and generation (PR #133) ----------
//
// The assignment lifecycle of the learning module: the generation job that produces an
// assignment, the assignment itself, its rubric, the submissions and the evaluations.
// See ./generation.ts and ./assignment.ts.

export * from './generation.js';
export * from './assignment.js';

// ---------- Lesson quiz ----------
//
// The quiz of one lesson: its questions, the attempts a learner makes of it and the graded
// result. See ./quiz.ts.

export * from './quiz.js';
