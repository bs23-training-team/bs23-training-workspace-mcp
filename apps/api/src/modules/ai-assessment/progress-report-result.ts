import { isObject } from './ai-assessment-report.js';

const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH'];
const LIMITS = { comment: 600, summary: 1500, gaps: 12, lessonSteps: 12, activities: 8, signals: 8 } as const;

/** Thrown with a message that names a questionId or a field and a rule, never text the trainee or the agent wrote. */
export class ReportResultError extends Error {}

const bad = (message: string): never => {
  throw new ReportResultError(message);
};

const text = (value: unknown, field: string, max: number, required = false): string => {
  if (typeof value !== 'string') return bad(`${field} must be text.`);
  if (required && value.trim() === '') return bad(`${field} must not be empty.`);
  if (value.length > max) return bad(`${field} is longer than ${max} characters.`);
  return value;
};

const list = (value: unknown, field: string, max: number): unknown[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return bad(`${field} must be a list.`);
  if (value.length > max) return bad(`${field} has more than ${max} entries.`);
  return value;
};

/**
 * Strictly checks what the agent sent. Returns the same shape `buildReport` reads. `writtenIds` are the questionIds that need a grade.
 * Messages carry a questionId, a field name and a rule, never an answer, a comment or a question.
 */
export function validateReportResult(result: unknown, writtenIds: readonly number[]): Record<string, unknown> {
  if (!isObject(result)) return bad('result must be a JSON object.');

  const answers = list(result.answers, 'answers', writtenIds.length + 1000);
  const seen = new Set<number>();
  for (const [index, entry] of answers.entries()) {
    const at = `answers[${index}]`;
    if (!isObject(entry)) return bad(`${at} must be an object.`);
    const { questionId, score } = entry;
    if (typeof questionId !== 'number' || !Number.isInteger(questionId)) return bad(`${at}.questionId must be a whole number.`);
    if (!writtenIds.includes(questionId)) return bad(`${at}: questionId ${questionId} is not a written question of this assessment.`);
    if (seen.has(questionId)) return bad(`questionId ${questionId} appears more than once in answers.`);
    seen.add(questionId);
    if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 100)
      return bad(`answers: score of questionId ${questionId} must be a whole number from 0 to 100.`);
    text(entry.comment, `answers: comment of questionId ${questionId}`, LIMITS.comment, true);
  }
  const missing = writtenIds.filter((id) => !seen.has(id));
  if (missing.length > 0) return bad(`answers is missing questionId ${missing.join(', ')}.`);

  text(result.summary ?? '', 'summary', LIMITS.summary);

  for (const [index, gap] of list(result.gaps, 'gaps', LIMITS.gaps).entries()) {
    if (!isObject(gap)) return bad(`gaps[${index}] must be an object.`);
    text(gap.topic, `gaps[${index}].topic`, 200, true);
    text(gap.gap, `gaps[${index}].gap`, 600, true);
    if (typeof gap.severity !== 'string' || !SEVERITIES.includes(gap.severity)) return bad(`gaps[${index}].severity must be LOW, MEDIUM or HIGH.`);
  }

  for (const [index, step] of list(result.lessonPlan, 'lessonPlan', LIMITS.lessonSteps).entries()) {
    if (!isObject(step)) return bad(`lessonPlan[${index}] must be an object.`);
    text(step.focus, `lessonPlan[${index}].focus`, 300, true);
    text(step.duration, `lessonPlan[${index}].duration`, 60, true);
    for (const activity of list(step.activities, `lessonPlan[${index}].activities`, LIMITS.activities)) text(activity, `lessonPlan[${index}].activities`, 400);
  }

  if (!isObject(result.aiUse)) return bad('aiUse must be an object.');
  const { likelihood, signals } = result.aiUse;
  if (typeof likelihood !== 'string' || !SEVERITIES.includes(likelihood)) return bad('aiUse.likelihood must be LOW, MEDIUM or HIGH.');
  for (const signal of list(signals, 'aiUse.signals', LIMITS.signals)) text(signal, 'aiUse.signals', 400);

  return result;
}
