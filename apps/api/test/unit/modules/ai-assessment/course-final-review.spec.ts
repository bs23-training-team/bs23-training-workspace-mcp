import { BadRequestException } from '@nestjs/common';
import type { AiAssessmentReport } from '@bs23/contracts';
import { applyReview, validateReview } from '../../../../src/modules/ai-assessment/course-final-review.js';

const item = (questionId: number, type: string, score: number, comment = 'agent') => ({
  questionId, type, topic: 'Git', question: 'Q', options: type === 'MCQ' ? ['a', 'b'] : [], correctOption: type === 'MCQ' ? 0 : null, answer: 'x', score, comment, secondsTaken: 5,
});
const draft = {
  score: 73,
  verdict: 'READY_FOR_INDUSTRY',
  transcript: [item(1, 'MCQ', 100, 'Right.'), item(2, 'THEORY', 60), item(3, 'HANDS_ON', 60)],
} as unknown as AiAssessmentReport;

const review = (marks: unknown) => validateReview({ marks }, draft);

describe('validateReview', () => {
  it('accepts whole marks from 0 to 100 for written questions, with the comment trimmed', () => {
    const edits = review([{ questionId: 2, score: 0, comment: ' ok ' }, { questionId: 3, score: 100, comment: '' }]);
    expect(edits.get(2)).toEqual({ score: 0, comment: 'ok' });
    expect(edits.get(3)).toEqual({ score: 100, comment: '' });
  });

  it.each([
    ['a negative mark', { questionId: 2, score: -1, comment: '' }],
    ['a mark above the maximum', { questionId: 2, score: 101, comment: '' }],
    ['a mark that is not whole', { questionId: 2, score: 55.5, comment: '' }],
    ['a mark that is text', { questionId: 2, score: '55', comment: '' }],
    ['an unknown question', { questionId: 99, score: 50, comment: '' }],
    ['an edit of a multiple choice question', { questionId: 1, score: 0, comment: '' }],
    ['a comment that is not text', { questionId: 2, score: 50, comment: 5 }],
    ['a comment that is too long', { questionId: 2, score: 50, comment: 'x'.repeat(601) }],
  ])('refuses %s', (_name, mark) => {
    expect(() => review([mark])).toThrow(BadRequestException);
  });

  it('refuses a question marked twice, and a body without a list', () => {
    expect(() => review([{ questionId: 2, score: 1, comment: '' }, { questionId: 2, score: 2, comment: '' }])).toThrow(BadRequestException);
    expect(() => validateReview({}, draft)).toThrow(BadRequestException);
    expect(() => validateReview(null, draft)).toThrow(BadRequestException);
  });

  it('does not repeat the question text in an error', () => {
    try {
      review([{ questionId: 99, score: 1, comment: '' }]);
    } catch (error) {
      expect((error as Error).message).toBe('Question 99 is not part of this assessment.');
    }
  });
});

describe('applyReview', () => {
  it('recomputes the score and the verdict itself, and counts the changed marks', () => {
    const { report, changed } = applyReview(draft, review([{ questionId: 2, score: 20, comment: 'weak' }, { questionId: 3, score: 60, comment: 'agent' }]));
    expect(report.transcript.map((t) => t.score)).toEqual([100, 20, 60]);
    expect(report.transcript[1]!.comment).toBe('weak');
    expect(report.score).toBe(60);
    expect(report.verdict).toBe('NEED_IMPROVEMENT');
    expect(changed).toBe(1);
  });

  it('keeps the draft untouched and counts a changed comment alone', () => {
    const { report, changed } = applyReview(draft, review([{ questionId: 3, score: 60, comment: 'better words' }]));
    expect(changed).toBe(1);
    expect(draft.transcript[2]!.comment).toBe('agent');
    expect(report.transcript[0]).toEqual(draft.transcript[0]);
  });

  it('ignores a stale stored score: the score is the average of the questions', () => {
    const { report } = applyReview(draft, review([{ questionId: 2, score: 100, comment: '' }, { questionId: 3, score: 100, comment: '' }]));
    expect(report.score).toBe(100);
    expect(report.verdict).toBe('READY_FOR_INDUSTRY');
  });

  it('changes nothing when no mark is sent', () => {
    const { report, changed } = applyReview(draft, review([]));
    expect(changed).toBe(0);
    expect(report.score).toBe(73);
  });
});
