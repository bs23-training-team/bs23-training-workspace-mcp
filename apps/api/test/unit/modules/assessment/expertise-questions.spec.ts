import { validateExpertiseQuestions } from '../../../../src/modules/assessment/expertise-question-output.js';
import { planExpertiseQuestions } from '../../../../src/modules/assessment/expertise-question-plan.js';
import { parseIntake } from '../../../../src/modules/assessment/intake-input.js';

const intake = parseIntake({
  q1: 'Currently learning',
  q2: ['Web Development'],
  q3: ['Backend'],
  q4: ['SQL'],
  skillAnswers: {
    SQL: {
      q5: 'Understand the basics',
      q6: 'Less than 1 month',
      q7: 'Have studied it but never used it',
    },
  },
  q8: ['No projects yet'],
  q10: { skills: ['SQL'] },
});

describe('planExpertiseQuestions', () => {
  const invariants = (minutes: number, marks: number) => {
    const plan = planExpertiseQuestions(intake, minutes, marks);
    expect(plan.length).toBeGreaterThan(0);
    expect(plan.length).toBeLessThanOrEqual(marks);
    expect(plan.reduce((sum, item) => sum + item.marks, 0)).toBe(marks);
    expect(plan.reduce((sum, item) => sum + item.estimatedMinutes, 0)).toBeLessThanOrEqual(minutes);
    expect(plan.every((item) => Number.isInteger(item.marks) && item.marks >= 1)).toBe(true);
    expect(plan.map((item) => item.position)).toEqual(plan.map((_, index) => index + 1));
    return plan;
  };

  it.each([[1, 1000], [3, 10], [180, 1], [180, 1000], [181, 7], [240, 100], [600, 1000], [2147483647, 1000]])(
    'fits %i minutes and allocates all %i marks, with at least one mark each',
    (minutes, marks) => {
      invariants(minutes, marks);
    },
  );

  // The count is not a fixed number: it comes out of the category cycle (1 + 2 + 4 + 5 = 12 minutes for 4 questions, 3 minutes a question).
  it.each([
    [60, 10, 10],
    [60, 50, 20],
    [120, 100, 40],
    [180, 100, 60],
    [240, 100, 80],
  ])('%i minutes and %i marks give %i questions', (minutes, marks, count) => {
    const plan = invariants(minutes, marks);
    expect(plan).toHaveLength(count);
    // The limit is the marks (10/60) or the minutes (the others); there is no other cap.
    expect(plan).toHaveLength(Math.min(marks, minutes / 3));
  });

  it('has no fixed cap: more than 12 questions when the time and marks allow it', () => {
    expect(planExpertiseQuestions(intake, 120, 100).length).toBeGreaterThan(12);
    expect(planExpertiseQuestions(intake, 12, 100)).toHaveLength(4);
  });

  it('gives one question and all the marks to a single mark, however long the time', () => {
    const plan = invariants(180, 1);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.marks).toBe(1);
  });

  it('never has more questions than marks, even with a big time budget', () => {
    expect(invariants(240, 5)).toHaveLength(5);
    expect(invariants(240, 13)).toHaveLength(13);
  });

  it.each([
    [100, 100, 35],
    [13, 100, 5],
    [11, 100, 6],
    [5, 100, 4],
    [2, 100, 2],
    [1, 100, 1],
  ])('%i minutes (not a multiple of 12) use the cycle as far as it fits: %i marks give %i questions', (minutes, marks, count) => {
    const plan = invariants(minutes, marks);
    expect(plan).toHaveLength(count);
    // Theory takes 1 minute, so the leftover of a cycle is always spent: the whole time is planned.
    expect(plan.reduce((sum, item) => sum + item.estimatedMinutes, 0)).toBe(minutes);
    // The cycle starts again from Theory each time, so Theory never has fewer questions than another category.
    const of = (category: string) => plan.filter((item) => item.category === category).length;
    for (const other of ['ANALYSIS', 'PROBLEM_SOLVING', 'PSEUDOCODE']) expect(of('THEORY')).toBeGreaterThanOrEqual(of(other));
  });

  it('spreads the four categories evenly: equal for whole cycles, and every category has the full cycles otherwise', () => {
    for (const [minutes, marks] of [[60, 50], [120, 100], [240, 100], [600, 1000], [12, 4]] as const) {
      const counts = ['THEORY', 'ANALYSIS', 'PROBLEM_SOLVING', 'PSEUDOCODE'].map((category) =>
        planExpertiseQuestions(intake, minutes, marks).filter((item) => item.category === category).length);
      expect(new Set(counts).size).toBe(1);
    }
    for (const [minutes, marks] of [[100, 100], [37, 100], [13, 100]] as const) {
      const plan = planExpertiseQuestions(intake, minutes, marks);
      const cycles = Math.floor(minutes / 12);
      for (const category of ['THEORY', 'ANALYSIS', 'PROBLEM_SOLVING', 'PSEUDOCODE']) {
        expect(plan.filter((item) => item.category === category).length).toBeGreaterThanOrEqual(cycles);
      }
    }
  });

  it('shares the marks as evenly as it can: they differ by at most one', () => {
    const marks = planExpertiseQuestions(intake, 240, 100).map((item) => item.marks);
    expect(Math.max(...marks) - Math.min(...marks)).toBeLessThanOrEqual(1);
    expect(marks).toHaveLength(80);
  });

  it('reuses the topics when there are more questions than topics, and never invents one', () => {
    const plan = planExpertiseQuestions(intake, 240, 100);
    const topics = new Set(plan.map((item) => item.topic));
    expect(topics.size).toBeLessThan(plan.length);
    // The skill (SQL), the areas of the Backend role and of the Web Development interest, and nothing else.
    expect([...topics].sort()).toEqual(['Data validation', 'HTTP APIs', 'SQL', 'Web Development']);
  });

  it('is deterministic and plans the largest case at once', () => {
    const started = Date.now();
    const plan = planExpertiseQuestions(intake, 2147483647, 1000);
    expect(Date.now() - started).toBeLessThan(500);
    expect(plan).toHaveLength(1000);
    expect(plan).toEqual(planExpertiseQuestions(intake, 2147483647, 1000));
  });
});

describe('validateExpertiseQuestions', () => {
  const slot = planExpertiseQuestions(intake, 1, 2)[0];
  const mcq = {
    position: slot.position,
    marks: slot.marks,
    estimatedMinutes: slot.estimatedMinutes,
    type: 'MCQ',
    text: 'Which statement is valid?',
    options: ['A', 'B', 'C', 'D'],
    correctIndex: 0,
  };

  it('accepts a complete MCQ with four distinct options', () => {
    expect(validateExpertiseQuestions({ questions: [mcq] }, [slot])).toHaveLength(1);
  });

  it.each([
    { options: ['A', 'B', 'C'] },
    { options: ['A', 'a', 'C', 'D'] },
    { correctIndex: 4 },
    { marks: 1 },
    { estimatedMinutes: 2 },
  ])('rejects invalid MCQ output %o', (changes) => {
    expect(() => validateExpertiseQuestions({ questions: [{ ...mcq, ...changes }] }, [slot])).toThrow();
  });

  it('rejects a written rubric whose marks do not match the plan', () => {
    const writtenSlot = { ...slot, formats: ['SHORT'] as const };
    const written = {
      position: slot.position, marks: slot.marks, estimatedMinutes: slot.estimatedMinutes,
      type: 'SHORT', text: 'Explain how this works.', rubric: [{ criterion: 'Explains the approach', marks: 1 }],
    };
    expect(() => validateExpertiseQuestions({ questions: [written] }, [writtenSlot])).toThrow(/add up/);
  });
});
