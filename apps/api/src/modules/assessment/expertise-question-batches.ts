import type { PlannedQuestion } from './expertise-question-plan.js';

/** A question set is written and saved in batches of this many questions (the last batch may be smaller). */
export const BATCH_SIZE = 10;

export function batchCount(plan: readonly PlannedQuestion[]): number {
  return Math.max(1, Math.ceil(plan.length / BATCH_SIZE));
}

/** The plan items of a 1-based batch: contiguous positions, in plan order. */
export function batchSlice(plan: readonly PlannedQuestion[], batch: number): PlannedQuestion[] {
  return plan.slice((batch - 1) * BATCH_SIZE, batch * BATCH_SIZE);
}
