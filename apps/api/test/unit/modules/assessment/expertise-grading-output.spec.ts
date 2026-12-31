import { gradingRubric, validateWrittenGrades } from '../../../../src/modules/assessment/expertise-grading-output.js';

const rubric = [{ criterion: 'Accuracy', marks: 2 }, { criterion: 'Clarity', marks: 1 }];
const written = [{ position: 1, question: 'Explain SQL.', answer: 'A response.', rubric }];
const first = { criterionIndex: 0, marks: 2, reason: 'Accurate.' };
const second = { criterionIndex: 1, marks: 0.5, reason: 'Partially clear.' };
const grade = (grades: unknown[], position = 1) =>
  validateWrittenGrades({ questions: [{ position, grades }] }, written);

describe('validateWrittenGrades', () => {
  it('adds valid fractional criterion marks', () => {
    expect(grade([first, second]).get(1)?.marksAwarded.toNumber()).toBe(2.5);
  });

  it.each([
    { marks: 2.01 }, { marks: -1 }, { marks: 1.001 },
    { criterionIndex: 1 }, { criterionIndex: undefined },
    { reason: '   ' }, { reason: 'a'.repeat(1001) },
  ])('rejects invalid criterion data', (change) => {
    expect(() => grade([{ ...first, ...change }, second])).toThrow();
  });

  it('rejects missing criteria and unknown question positions', () => {
    expect(() => grade([first])).toThrow();
    expect(() => grade([first, second], 2)).toThrow();
  });
});

describe('gradingRubric', () => {
  it('requires positive integer criterion marks that sum to the question marks', () => {
    expect(gradingRubric(rubric, 3)).toEqual(rubric);
    expect(() => gradingRubric(rubric, 2)).toThrow();
    for (const marks of [0, -1, 1.001]) {
      expect(() => gradingRubric([{ criterion: 'Accuracy', marks }], 1)).toThrow();
    }
    expect(() => gradingRubric([{ criterion: '', marks: 1 }], 1)).toThrow();
  });
});
