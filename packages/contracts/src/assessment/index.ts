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
