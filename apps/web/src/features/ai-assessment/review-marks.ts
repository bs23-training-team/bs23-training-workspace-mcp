import type { AiAssessmentReport, ConfirmFinalGradesRequest } from "@bs23/contracts";

/** The most a PM can give for one question. The server checks the same limits and recomputes the score. */
export const MAX_MARK = 100;
export const COMMENT_MAX = 600;

export type MarkDraft = { score: string; comment: string };

/** The editable theory and code questions of a draft report, as the form shows them. MCQ is marked by the server and is not editable. */
export function initialMarks(report: AiAssessmentReport): Record<number, MarkDraft> {
  return Object.fromEntries(report.transcript.filter((t) => t.type !== "MCQ").map((t) => [t.questionId, { score: String(t.score), comment: t.comment }]));
}

/** A mark is a whole number from 0 to the maximum. Returns the message to show, or null when it is fine. */
export function markError(mark: MarkDraft): string | null {
  if (!/^\d{1,3}$/.test(mark.score.trim()) || Number(mark.score) > MAX_MARK) return `A mark is a whole number from 0 to ${MAX_MARK}.`;
  if (mark.comment.length > COMMENT_MAX) return `The comment can have up to ${COMMENT_MAX} characters.`;
  return null;
}

/** The request body for "Confirm grades", or null while a mark is not valid. */
export function confirmBody(marks: Record<number, MarkDraft>): ConfirmFinalGradesRequest | null {
  const entries = Object.entries(marks);
  if (entries.some(([, m]) => markError(m) !== null)) return null;
  return { marks: entries.map(([id, m]) => ({ questionId: Number(id), score: Number(m.score), comment: m.comment.trim() })) };
}

/** The overall score the PM would get, shown as a preview only; the server computes the real one. */
export function previewScore(report: AiAssessmentReport, marks: Record<number, MarkDraft>): number {
  const scores = report.transcript.map((t) => {
    const m = marks[t.questionId];
    return m && markError(m) === null ? Number(m.score) : t.score;
  });
  return scores.length === 0 ? 0 : Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
}
