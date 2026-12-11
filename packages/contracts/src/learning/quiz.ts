// Owner: E05. Types shared by apps/api and apps/web for the lesson quiz.
//
// The quiz belongs to ONE lesson, not to a topic: a learner opens a lesson, and the lesson has a
// quiz or it has none. A lesson gets exactly one quiz — it is generated once, when the lesson
// has no quiz yet, and it is never regenerated.
//
// The quiz is E05's own. It is not E03's expertise question set and it does not map onto one:
// E03 owns exams of a person, E05 owns the quiz that checks one lesson.
//
// A route answers an error with an HTTP status and a JSON message.

/** The kind of a quiz question. */
export const LESSON_QUIZ_QUESTION_TYPES = ['THEORETICAL', 'ANALYTICAL'] as const;
export type LessonQuizQuestionType = (typeof LESSON_QUIZ_QUESTION_TYPES)[number];

/** The state of one attempt of a lesson quiz. */
export const LESSON_QUIZ_ATTEMPT_STATUSES = ['IN_PROGRESS', 'SUBMITTED'] as const;
export type LessonQuizAttemptStatus = (typeof LESSON_QUIZ_ATTEMPT_STATUSES)[number];

/** How many questions a lesson quiz holds in total. */
export const LESSON_QUIZ_TOTAL_QUESTIONS = 15;

/** How many `THEORETICAL` questions a lesson quiz holds. */
export const LESSON_QUIZ_THEORETICAL_QUESTIONS = 8;

/** How many `ANALYTICAL` questions a lesson quiz holds. */
export const LESSON_QUIZ_ANALYTICAL_QUESTIONS = 7;

/** How many options every question has. */
export const LESSON_QUIZ_OPTIONS_PER_QUESTION = 4;

/** The labels of the options, in order. */
export const LESSON_QUIZ_OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

/** One option of a question, as the learner sees it. */
export interface LessonQuizOptionView {
    id: string;
    /** The label of the option: 'A', 'B', 'C' or 'D'. */
    label: string;
    /** The text of the option. */
    text: string;
}

/** One question of a lesson quiz, as the learner sees it. */
export interface LessonQuizQuestionView {
    id: string;
    /** The position of the question in the quiz, counting from 1. */
    position: number;
    /** The kind of question it is. */
    type: LessonQuizQuestionType;
    /** The text of the question. */
    text: string;
    /** The marks the question is worth. */
    marks: number;
    /** The four options, in order. */
    options: LessonQuizOptionView[];
}

/** The quiz of one lesson, as the learner sees it. */
export interface LessonQuizView {
    id: string;
    /** The lesson the quiz belongs to. */
    lessonId: string;
    /** The title of the lesson. */
    lessonTitle: string;
    /** The hash of the lesson content the quiz was made from. */
    contentHash: string;
    /** How many questions the quiz holds. */
    totalQuestions: number;
    /** How many `THEORETICAL` questions the quiz holds. */
    theoreticalCount: number;
    /** How many `ANALYTICAL` questions the quiz holds. */
    analyticalCount: number;
    /** When the quiz was generated, as an ISO string. */
    generatedAt: string;
    /** The questions, in order. */
    questions: LessonQuizQuestionView[];
}

/**
 * The result of one answered question.
 *
 * It is only sent after the attempt has been submitted: it says what the learner chose, what the
 * right answer was, and why.
 */
export interface LessonQuizResponseResult {
    /** The question that was answered. */
    questionId: string;
    /** The position of the question in the quiz, counting from 1. */
    position: number;
    /** The text of the question. */
    questionText: string;
    /** The kind of question it is. */
    type: LessonQuizQuestionType;
    /** The option the learner chose. null when the question was left unanswered. */
    selectedOptionId: string | null;
    /** The label of the option the learner chose. null when the question was left unanswered. */
    selectedLabel: string | null;
    /** The text of the option the learner chose. null when the question was left unanswered. */
    selectedText: string | null;
    /** The label of the correct option. */
    correctLabel: string;
    /** The text of the correct option. */
    correctText: string;
    /** true when the learner chose the correct option. */
    isCorrect: boolean;
    /** The marks the learner earned for this question. */
    marksAwarded: number;
    /** The marks the question was worth. */
    marks: number;
    /** Why the correct answer is correct. */
    explanation: string;
}

/** One attempt of a lesson quiz, as the learner sees it. */
export interface LessonQuizAttemptView {
    id: string;
    /** The quiz the attempt belongs to. */
    quizId: string;
    /** The lesson the attempt belongs to. */
    lessonId: string;
    /** The attempt number of this learner for this quiz, counting from 1. */
    attemptNo: number;
    /** The state of the attempt. */
    status: LessonQuizAttemptStatus;
    /** The marks the learner earned. null while the attempt is still open. */
    score: number | null;
    /** The marks the quiz is worth. */
    totalMarks: number;
    /** When the attempt was started, as an ISO string. */
    startedAt: string;
    /** When the attempt was submitted, as an ISO string. null while it is still open. */
    submittedAt: string | null;
    /** The result of every question. Only sent once the attempt has been submitted. */
    responses: LessonQuizResponseResult[];
}

/**
 * Where the quiz of a lesson stands. A Claude agent writes it through the MCP task queue, so a lesson may have no quiz yet:
 * `PREPARING` while a task is open, `WAITING_FOR_PM` when the task failed or was cancelled and a PM has to retry it.
 */
export type LessonQuizState = 'READY' | 'PREPARING' | 'WAITING_FOR_PM';

/** The answer of POST /learning/lesson-quizzes/:lessonId/attempts while the lesson has no quiz yet. No attempt is made. */
export interface LessonQuizNotReady {
  state: Exclude<LessonQuizState, 'READY'>;
}

/**
 * The quiz of a lesson, with the learner's attempts of it.
 *
 * This is the answer of GET /learning/lesson-quizzes/:lessonId.
 */
export interface LessonQuizResult {
    /** `READY` when the lesson has its quiz; otherwise `quiz` is null. */
    state: LessonQuizState;
    /** The lesson the quiz belongs to. */
    lessonId: string;
    /** The lesson title. */
    lessonTitle: string;
    /** The quiz, or null when the lesson has none yet. */
    quiz: LessonQuizView | null;
    /** The learner's attempts of the quiz, newest first. */
    attempts: LessonQuizAttemptView[];
}

/**
 * The answer of POST /learning/lesson-quizzes/:lessonId/attempts.
 *
 * The attempt is created open: the learner answers the questions and hands them in with a second
 * call. A quiz of a lesson is never regenerated, so an attempt of an existing quiz is never
 * invalidated by a later generation.
 */
export interface LessonQuizAttemptStarted {
    id: string;
    /** The quiz the attempt belongs to. */
    quizId: string;
    /** The lesson the attempt belongs to. */
    lessonId: string;
    /** The attempt number of this learner for this quiz, counting from 1. */
    attemptNo: number;
    /** The state of the attempt. Always `IN_PROGRESS` here. */
    status: LessonQuizAttemptStatus;
    /** The marks the quiz is worth. */
    totalMarks: number;
    /** When the attempt was started, as an ISO string. */
    startedAt: string;
}

/**
 * The answer of POST /learning/lesson-quizzes/attempts/:attemptId/submit.
 *
 * The attempt is graded and the feedback is in the same answer: the learner does not have to make
 * a second call to see why an answer was wrong.
 */
export interface LessonQuizAttemptSubmitted {
    id: string;
    /** The quiz the attempt belongs to. */
    quizId: string;
    /** The lesson the attempt belongs to. */
    lessonId: string;
    /** The attempt number of this learner for this quiz, counting from 1. */
    attemptNo: number;
    /** The state of the attempt. Always `SUBMITTED` here. */
    status: LessonQuizAttemptStatus;
    /** The marks the learner earned. */
    score: number;
    /** The marks the quiz is worth. */
    totalMarks: number;
    /** The share of the quiz that was answered correctly, 0-100. */
    scorePct: number;
    /** When the attempt was submitted, as an ISO string. */
    submittedAt: string;
    /** The result of every question, in order. */
    responses: LessonQuizResponseResult[];
}

/** One lesson quiz the learner has handed in at least once, with the results of the attempts. */
export interface LessonQuizSummaryItem {
    courseId: string;
    courseTitle: string;
    lessonId: string;
    lessonTitle: string;
    /** How many times the learner handed this quiz in. */
    attempts: number;
    /** The best attempt, as a percentage 0-100. */
    bestPct: number;
    /** The newest attempt, as a percentage 0-100. */
    latestPct: number;
    /** When the newest attempt was handed in, as an ISO string. */
    lastSubmittedAt: string;
}

/**
 * The lesson quiz results of one learner, for the assigned courses only. Only handed-in attempts count.
 * Used by the trainee dashboard.
 */
export interface LessonQuizSummary {
    /** How many different lesson quizzes the learner has handed in. */
    quizzesTaken: number;
    /** All handed-in attempts. */
    attempts: number;
    /** The mean of the best percentage of each quiz, null when none was taken. */
    averageBestPct: number | null;
    /** One row per quiz, newest hand-in first. */
    items: LessonQuizSummaryItem[];
}
