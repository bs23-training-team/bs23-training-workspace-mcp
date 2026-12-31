import { AI_ASSESSMENT_LIMITS, MCQ_OPTION_COUNT, type AiAssessmentQuestion } from '@bs23/contracts';
import { isObject } from './ai-assessment-report.js';
import type { QuestionType } from './progress-questions-instructions.js';

/** Thrown with a message that names a question and a field, never question, option or point text. */
export class QuestionsResultError extends Error {}
const bad = (message: string): never => {
  throw new QuestionsResultError(message);
};

export const clampDuration = (minutes: number) => Math.min(240, Math.max(5, Math.round(minutes)));

/**
 * Strictly checks what the agent wrote. Returns the questions with ids 1..n and the duration (the minutes added up, 5 to 240).
 * "Question 3" is the third entry of `questions` (1-based).
 */
export function validateQuestionsResult(
  result: unknown,
  rules: { count: number; allowedTypes: readonly QuestionType[]; topics: readonly string[] },
): { questions: AiAssessmentQuestion[]; durationMin: number } {
  if (!isObject(result) || !Array.isArray(result.questions)) return bad('result must be an object with a questions list.');
  if (result.questions.length !== rules.count) return bad(`questions must have exactly ${rules.count} entries.`);
  let minutes = 0;
  const questions = result.questions.map((raw: unknown, index): AiAssessmentQuestion => {
    const at = `Question ${index + 1}`;
    if (!isObject(raw)) return bad(`${at} must be an object.`);
    const type = raw.type;
    if (typeof type !== 'string' || !(rules.allowedTypes as readonly string[]).includes(type)) return bad(`${at}: type is not an allowed type.`);
    const topic = typeof raw.topic === 'string' ? rules.topics.find((t) => t.toLowerCase() === (raw.topic as string).trim().toLowerCase()) : undefined;
    if (topic === undefined) return bad(`${at}: topic is not one of the topics.`);
    if (typeof raw.text !== 'string' || raw.text.trim() === '') return bad(`${at}: text must not be empty.`);
    if (raw.text.trim().length > AI_ASSESSMENT_LIMITS.text) return bad(`${at}: text is longer than ${AI_ASSESSMENT_LIMITS.text} characters.`);
    if (typeof raw.minutes !== 'number' || !Number.isInteger(raw.minutes) || raw.minutes < 1 || raw.minutes > 20)
      return bad(`${at}: minutes must be a whole number from 1 to 20.`);
    minutes += raw.minutes;

    let options: string[] = [];
    let correctOption: number | null = null;
    if (type === 'MCQ') {
      if (!Array.isArray(raw.options) || raw.options.length !== MCQ_OPTION_COUNT) return bad(`${at}: options must have exactly ${MCQ_OPTION_COUNT} entries.`);
      options = raw.options.map((option: unknown) => {
        if (typeof option !== 'string' || option.trim() === '') return bad(`${at}: an option is empty or not text.`);
        if (option.trim().length > 300) return bad(`${at}: an option is longer than 300 characters.`);
        return option.trim();
      });
      if (new Set(options.map((o) => o.toLowerCase())).size !== MCQ_OPTION_COUNT) return bad(`${at}: options must be distinct.`);
      const right = raw.correctOption;
      if (typeof right !== 'number' || !Number.isInteger(right) || right < 0 || right >= MCQ_OPTION_COUNT) return bad(`${at}: correctOption must be a whole number from 0 to 3.`);
      correctOption = right;
    } else {
      if (raw.options !== undefined && !(Array.isArray(raw.options) && raw.options.length === 0)) return bad(`${at}: a written question has no options.`);
      if (raw.correctOption !== undefined && raw.correctOption !== null) return bad(`${at}: a written question has no correctOption.`);
    }

    const points = raw.expectedPoints === undefined ? [] : raw.expectedPoints;
    if (!Array.isArray(points) || points.length > 8) return bad(`${at}: expectedPoints must be a list of at most 8.`);
    if (type !== 'MCQ' && points.length === 0) return bad(`${at}: expectedPoints needs 1 to 8 entries.`);
    const expectedPoints = points.map((point: unknown) => {
      if (typeof point !== 'string' || point.trim() === '') return bad(`${at}: an expected point is empty or not text.`);
      if (point.trim().length > 400) return bad(`${at}: an expected point is longer than 400 characters.`);
      return point.trim();
    });
    return { id: index + 1, type: type as QuestionType, topic, text: raw.text.trim(), options, correctOption, expectedPoints };
  });
  return { questions, durationMin: clampDuration(minutes) };
}
