import type { AssessmentIntegrity, IntegrityCounts, IntegrityLevel } from '@bs23/contracts';

/** HIGH when the trainee pasted into a written answer this many times or more. */
export const HIGH_ANSWER_PASTE_AT = 1;
/** HIGH when the trainee left the assessment tab or window this many times or more. */
export const HIGH_AWAY_AT = 5;

export const INTEGRITY_RULES = ['AWAY', 'QUESTION_COPY', 'ANSWER_PASTE'] as const;
const INTEGRITY_LEVELS: readonly IntegrityLevel[] = ['CLEAR', 'REVIEW', 'HIGH'];

export const noIntegrityCounts = (): IntegrityCounts => ({ AWAY: 0, QUESTION_COPY: 0, ANSWER_PASTE: 0 });

/** CLEAR with no events; HIGH on a paste into an answer or many AWAY events; REVIEW for anything else. A signal, not a verdict. */
export function deriveIntegrity(counts: IntegrityCounts): AssessmentIntegrity {
  const total = counts.AWAY + counts.QUESTION_COPY + counts.ANSWER_PASTE;
  let level: IntegrityLevel = 'REVIEW';
  if (total === 0) level = 'CLEAR';
  else if (counts.ANSWER_PASTE >= HIGH_ANSWER_PASTE_AT || counts.AWAY >= HIGH_AWAY_AT) level = 'HIGH';
  return { level, counts };
}

/** `REVIEW` keeps REVIEW and HIGH, `HIGH` keeps HIGH. */
export function meetsIntegrity(level: IntegrityLevel, atLeast: IntegrityLevel): boolean {
  return INTEGRITY_LEVELS.indexOf(level) >= INTEGRITY_LEVELS.indexOf(atLeast);
}
