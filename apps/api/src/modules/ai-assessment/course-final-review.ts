import { BadRequestException } from '@nestjs/common';
import type { AiAssessmentReport, ConfirmFinalGradesRequest } from '@bs23/contracts';
import { READY_SCORE, isObject, str } from './ai-assessment-report.js';

/** The most a PM can give for one question (every question counts 0 to 100, the overall score is their average). */
export const MAX_MARK = 100;
const COMMENT_MAX = 600;

export type MarkEdit = { score: number; comment: string };

/**
 * Checks what the PM sent against the agent's draft. Only theory and code questions can be marked (MCQ is marked by the server), every
 * mark is a whole number from 0 to MAX_MARK, and a question can be named once. Messages name a question number, never its text.
 */
export function validateReview(body: unknown, draft: AiAssessmentReport): Map<number, MarkEdit> {
  if (!isObject(body) || !Array.isArray(body.marks)) throw new BadRequestException('marks must be a list.');
  const byId = new Map(draft.transcript.map((t) => [t.questionId, t]));
  const edits = new Map<number, MarkEdit>();
  for (const raw of body.marks as unknown[]) {
    if (!isObject(raw)) throw new BadRequestException('Each mark must be an object.');
    const id = raw.questionId;
    if (typeof id !== 'number' || !Number.isInteger(id)) throw new BadRequestException('questionId must be a whole number.');
    const item = byId.get(id);
    if (!item) throw new BadRequestException(`Question ${id} is not part of this assessment.`);
    if (item.type === 'MCQ') throw new BadRequestException(`Question ${id} is multiple choice: its mark is set by the server.`);
    if (edits.has(id)) throw new BadRequestException(`Question ${id} is marked twice.`);
    const score = raw.score;
    if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > MAX_MARK) {
      throw new BadRequestException(`Question ${id}: the mark must be a whole number from 0 to ${MAX_MARK}.`);
    }
    if (typeof raw.comment !== 'string') throw new BadRequestException(`Question ${id}: the comment must be text.`);
    if (raw.comment.length > COMMENT_MAX) throw new BadRequestException(`Question ${id}: the comment is longer than ${COMMENT_MAX} characters.`);
    edits.set(id, { score, comment: str(raw.comment, COMMENT_MAX) });
  }
  return edits;
}

/**
 * The confirmed report: the agent's draft with the PM's marks and comments laid over it. The server recomputes the score itself
 * (the average of every question, as `buildReport` does); nothing a client sends as a score is read. `changed` counts the marks or
 * comments that differ from the draft.
 */
export function applyReview(draft: AiAssessmentReport, edits: Map<number, MarkEdit>): { report: AiAssessmentReport; changed: number } {
  let changed = 0;
  const transcript = draft.transcript.map((item) => {
    const edit = edits.get(item.questionId);
    if (!edit) return item;
    if (edit.score !== item.score || edit.comment !== item.comment) changed += 1;
    return { ...item, score: edit.score, comment: edit.comment };
  });
  const score = transcript.length > 0 ? Math.round(transcript.reduce((sum, t) => sum + t.score, 0) / transcript.length) : 0;
  return { report: { ...draft, transcript, score, verdict: score >= READY_SCORE ? 'READY_FOR_INDUSTRY' : 'NEED_IMPROVEMENT' }, changed };
}

export type { ConfirmFinalGradesRequest };
