import { proposalEvidence, suggestionsReason } from '../../../../src/modules/assessment/expertise-course-proposals.js';

const marks = (value: number) => ({ toNumber: () => value });
const questions = [
  { questionId: 'q1', topic: 'SQL', marks: 8 },
  { questionId: 'q2', topic: 'Git', marks: 12 },
];
const answered = (sql: number, git: number) => [
  { questionId: 'q1', marksAwarded: marks(sql) },
  { questionId: 'q2', marksAwarded: marks(git) },
];

describe('suggestionsReason', () => {
  it('NONE_NEEDED_ALL_SKILLS_AT_OR_ABOVE_80 when every assessed skill is at 80 percent or more', () => {
    const strong = proposalEvidence(questions, answered(7, 12));
    expect(strong).toEqual([]);
    expect(suggestionsReason(questions, strong, true)).toBe('NONE_NEEDED_ALL_SKILLS_AT_OR_ABOVE_80');
  });

  it('uses the same 80 percent rule as proposalEvidence: exactly 80 is fine, just below is not', () => {
    const exact = proposalEvidence([{ questionId: 'q', topic: 'SQL', marks: 10 }], [{ questionId: 'q', marksAwarded: marks(8) }]);
    expect(suggestionsReason([{ topic: 'SQL', marks: 10 }], exact, false)).toBe('NONE_NEEDED_ALL_SKILLS_AT_OR_ABOVE_80');
    const below = proposalEvidence([{ questionId: 'q', topic: 'SQL', marks: 10 }], [{ questionId: 'q', marksAwarded: marks(7.99) }]);
    expect(suggestionsReason([{ topic: 'SQL', marks: 10 }], below, false)).toBe('WAITING_FOR_AGENT');
  });

  it('NO_TOPIC_ON_QUESTIONS when no question carries a topic (or there are no questions)', () => {
    const blank = [{ questionId: 'q1', topic: '   ', marks: 5 }];
    expect(suggestionsReason(blank, proposalEvidence(blank, []), true)).toBe('NO_TOPIC_ON_QUESTIONS');
    expect(suggestionsReason([], [], true)).toBe('NO_TOPIC_ON_QUESTIONS');
  });

  it('WAITING_FOR_AGENT while the task is open, WAITING_FOR_PM when it failed', () => {
    const evidence = proposalEvidence(questions, answered(0, 0));
    expect(suggestionsReason(questions, evidence, false)).toBe('WAITING_FOR_AGENT');
    expect(suggestionsReason(questions, evidence, false, 'PREPARING')).toBe('WAITING_FOR_AGENT');
    expect(suggestionsReason(questions, evidence, false, 'WAITING_FOR_PM')).toBe('WAITING_FOR_PM');
  });

  it('READY when the suggestions are saved', () => {
    const evidence = proposalEvidence(questions, answered(0, 0));
    expect(suggestionsReason(questions, evidence, true)).toBe('READY');
  });
});
