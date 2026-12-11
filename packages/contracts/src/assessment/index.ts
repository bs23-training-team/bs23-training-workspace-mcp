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
