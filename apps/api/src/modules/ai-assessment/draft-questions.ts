import type { AiAssessmentQuestion } from '@bs23/contracts';

const same = (a: AiAssessmentQuestion, b: AiAssessmentQuestion) =>
  a.type === b.type &&
  a.topic === b.topic &&
  a.text === b.text &&
  a.correctOption === b.correctOption &&
  a.options.length === b.options.length &&
  a.options.every((option, i) => option === b.options[i]) &&
  a.expectedPoints.length === b.expectedPoints.length &&
  a.expectedPoints.every((point, i) => point === b.expectedPoints[i]);

/**
 * The PM can only remove questions of a draft. Every posted question must be one of the draft's questions (same type, topic, text,
 * options, right option and expected points; the number may differ because the page renumbers), in the draft's order, and at least one
 * is kept. Returns the draft's own questions that were kept, numbered 1..n, or null when the posted list is not such a selection.
 * The stored questions are the draft's, never the posted text.
 */
export function keepFromDraft(draft: AiAssessmentQuestion[], posted: AiAssessmentQuestion[]): AiAssessmentQuestion[] | null {
  if (posted.length === 0 || posted.length > draft.length) return null;
  const kept: AiAssessmentQuestion[] = [];
  let at = 0;
  for (const question of posted) {
    while (at < draft.length && !same(draft[at]!, question)) at += 1;
    if (at === draft.length) return null;
    kept.push(draft[at]!);
    at += 1;
  }
  return kept.map((question, index) => ({ ...question, id: index + 1 }));
}
