import { buildRuleAnalysis, commentFor } from '../../../../src/modules/assessment/expertise-skill-rule.js';

const skill = (name: string, status: 'STRONG' | 'DEVELOPING' | 'NEEDS_REVISION' | 'NOT_ASSESSED', percentage: number | null) =>
  ({ skillId: name, name, status, priority: 'LOW', total: 1, correct: 1, skipped: 0, marksAwarded: 1, marksPossible: 1, percentage }) as never;

describe('skill analysis rule (F4, no AI)', () => {
  it.each([
    ['STRONG', 90, 'apply'],
    ['STRONG', 100, 'apply'],
    ['STRONG', 89.99, 'maintain'],
    ['STRONG', 80, 'maintain'],
    ['DEVELOPING', 70, 'practice'],
    ['NEEDS_REVISION', 10, 'review'],
    ['NOT_ASSESSED', null, 'sample'],
  ] as const)('%s at %s percent gets %s', (status, percentage, comment) => {
    expect(commentFor({ status, percentage })).toBe(comment);
  });

  it('groups skills by status with the saved comment text', () => {
    const analysis = buildRuleAnalysis({
      marksObtained: 7,
      totalMarks: 10,
      skills: [skill('Git', 'STRONG', 95), skill('SQL', 'DEVELOPING', 65), skill('CSS', 'NEEDS_REVISION', 20), skill('Docker', 'NOT_ASSESSED', null)],
    });
    expect(analysis.marksObtained).toBe(7);
    expect(analysis.totalMarks).toBe(10);
    expect(analysis.strengths.map((s) => [s.name, s.comment])).toEqual([['Git', 'Build on this strength by applying it in a small project.']]);
    expect(analysis.practice.map((s) => [s.name, s.comment])).toEqual([
      ['SQL', 'Practise a focused exercise and check your reasoning afterward.'],
      ['CSS', 'Review the fundamentals and work through a guided example.'],
    ]);
    expect(analysis.notAssessed.map((s) => [s.name, s.comment])).toEqual([['Docker', 'Try an assessment question to establish a baseline.']]);
  });

  it('keeps a strong skill below 90 percent at "maintain"', () => {
    const { strengths } = buildRuleAnalysis({ marksObtained: 1, totalMarks: 1, skills: [skill('Git', 'STRONG', 85)] });
    expect(strengths[0].comment).toBe('Maintain this strength with regular practice.');
  });
});
