import {
  type AiAssessmentGap,
  type AiAssessmentLessonStep,
  type AiAssessmentQuestion,
  type AiAssessmentReport,
  type AiAssessmentReportRequest,
  type AiUseLikelihood,
} from '@bs23/contracts';
import { AI_USE_DISCLAIMER, AI_USE_PROTECTIONS, combineLikelihood, measureAiUse } from './ai-use-signals.js';

export const READY_SCORE = 70;
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const strings = (v: unknown, n: number, max: number) =>
  Array.isArray(v) ? v.map((x) => str(x, max)).filter((x) => x !== '').slice(0, n) : [];

/** One written question with the answer given: what the agent grades. No name and no id except the question's own number. */
export type WrittenItem = { questionId: number; type: string; topic: string; question: string; expectedPoints: string[]; answer: string };

/** The written (non multiple choice) questions with their answers. A multiple choice question is marked by `buildReport` itself. */
export function writtenItems(input: Pick<AiAssessmentReportRequest, 'questions' | 'answers'>): WrittenItem[] {
  const answerOf = new Map(input.answers.map((a) => [a.questionId, a]));
  return input.questions
    .filter((q: AiAssessmentQuestion) => q.type !== 'MCQ')
    .map((q) => ({
      questionId: q.id,
      type: q.type,
      topic: q.topic,
      question: q.text,
      expectedPoints: q.expectedPoints,
      answer: answerOf.get(q.id)?.answer ?? '',
    }));
}

/**
 * Builds the report from the saved answers and the grading the AI agent gave (`modelOutput`, `{}` when there is nothing to grade).
 * Pure: it marks multiple choice questions itself, lists every question with the answer given, scores, decides the verdict, and
 * combines the measured AI-use signals with the agent's reading.
 */
export function buildReport(input: AiAssessmentReportRequest, modelOutput: unknown, awayOutsideQuestions = 0): AiAssessmentReport {
  const { setup, questions, answers } = input;
  const answerOf = new Map(answers.map((a) => [a.questionId, a]));
  const out = isObject(modelOutput) ? modelOutput : {};

  const graded = new Map<number, { score: number; comment: string }>();
  for (const a of Array.isArray(out.answers) ? out.answers : []) {
    if (!isObject(a) || typeof a.questionId !== 'number') continue;
    const score = typeof a.score === 'number' && Number.isFinite(a.score) ? Math.min(100, Math.max(0, Math.round(a.score))) : 0;
    graded.set(a.questionId, { score, comment: str(a.comment, 600) });
  }
  // Every question and the answer given are listed, as asked, even when the model skipped one.
  const transcript = questions.map((q) => {
    if (q.type === 'MCQ') {
      const chosen = answerOf.get(q.id)?.selectedOption ?? null;
      const picked = chosen !== null ? (q.options[chosen] ?? null) : null;
      const right = q.correctOption !== null ? (q.options[q.correctOption] ?? '') : '';
      const correct = chosen !== null && chosen === q.correctOption;
      return {
        questionId: q.id,
        type: q.type,
        topic: q.topic,
        question: q.text,
        answer: picked ?? '',
        options: q.options,
        correctOption: q.correctOption,
        score: correct ? 100 : 0,
        comment: picked === null ? 'No option chosen.' : correct ? 'Correct.' : `Wrong. The right answer: ${right}`,
      };
    }
    const answer = answerOf.get(q.id)?.answer ?? '';
    const g = graded.get(q.id);
    return {
      questionId: q.id,
      type: q.type,
      topic: q.topic,
      question: q.text,
      answer,
      options: [],
      correctOption: null,
      score: answer === '' ? 0 : (g?.score ?? 0),
      comment: answer === '' ? 'No answer given.' : (g?.comment ?? 'Not graded.'),
    };
  });
  const score = transcript.length > 0 ? Math.round(transcript.reduce((s, t) => s + t.score, 0) / transcript.length) : 0;

  const gaps: AiAssessmentGap[] = (Array.isArray(out.gaps) ? out.gaps : []).filter(isObject).slice(0, 12).map((g) => ({
    topic: str(g.topic, 200),
    gap: str(g.gap, 600),
    severity: g.severity === 'HIGH' || g.severity === 'MEDIUM' ? g.severity : 'LOW',
  }));
  const lessonPlan: AiAssessmentLessonStep[] = (Array.isArray(out.lessonPlan) ? out.lessonPlan : []).filter(isObject).slice(0, 12).map((s, i) => ({
    step: i + 1,
    focus: str(s.focus, 300),
    activities: strings(s.activities, 8, 400),
    duration: str(s.duration, 60),
  }));

  const measured = measureAiUse(questions, answers, awayOutsideQuestions);
  const modelUse = isObject(out.aiUse) ? out.aiUse : {};
  const modelLikelihood: AiUseLikelihood =
    modelUse.likelihood === 'HIGH' || modelUse.likelihood === 'MEDIUM' ? modelUse.likelihood : 'LOW';

  return {
    assessmentDate: input.assessmentDate,
    candidate: setup.candidate,
    topics: setup.topics,
    depth: setup.depth,
    verdict: score >= READY_SCORE ? 'READY_FOR_INDUSTRY' : 'NEED_IMPROVEMENT',
    score,
    summary: str(out.summary, 1500),
    transcript,
    gaps,
    lessonPlan,
    aiUse: {
      likelihood: combineLikelihood(measured.points, modelLikelihood),
      signals: [
        ...measured.signals,
        ...strings(modelUse.signals, 8, 400).map((signal) => ({ source: 'ai' as const, signal })),
      ],
      protections: AI_USE_PROTECTIONS,
      disclaimer: AI_USE_DISCLAIMER,
    },
  };
}
