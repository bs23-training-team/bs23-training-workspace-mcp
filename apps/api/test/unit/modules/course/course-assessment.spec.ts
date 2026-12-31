import { COURSE_ASSESSMENT_TOTAL, CourseAssessmentError, summaryBullets, validateCourseAssessment } from '../../../../src/modules/course/course-assessment.js';
import { validAssessmentResult } from '../../../support/modules/course/course-assessment.fixture.js';

const TOPICS = ['Git basics', 'Branching'];

describe('summaryBullets', () => {
  it('returns the bullets under "## Summary" and stops at the next heading', () => {
    const md = '# Title\n\n## Theory\n- not this\n\n## Summary\n- one\n* two\n\n- three\n\n## Next\n- no';
    expect(summaryBullets(md)).toEqual(['one', 'two', 'three']);
  });

  it('is empty when there is no Summary section', () => {
    expect(summaryBullets('# Title\n\n## Theory\n- a')).toEqual([]);
  });
});

describe('validateCourseAssessment', () => {
  it('accepts 6 MCQ, 3 THEORY and 3 code questions, numbers them and adds the minutes up', () => {
    const { questions, durationMin } = validateCourseAssessment(validAssessmentResult(TOPICS), TOPICS);
    expect(questions).toHaveLength(COURSE_ASSESSMENT_TOTAL);
    expect(questions.map((q) => q.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(durationMin).toBe(6 * 2 + 6 * 6);
  });

  it('refuses a wrong total', () => {
    const result = validAssessmentResult(TOPICS);
    result.questions.pop();
    expect(() => validateCourseAssessment(result, TOPICS)).toThrow(/exactly 12/);
  });

  it('refuses the right total with the wrong mix', () => {
    const result = validAssessmentResult(TOPICS);
    result.questions[11] = { ...result.questions[0]!, text: 'Another multiple choice?', options: ['A1', 'B1', 'C1', 'D1'] };
    expect(() => validateCourseAssessment(result, TOPICS)).toThrow(/exactly 6 MCQ/);
    const theory = validAssessmentResult(TOPICS);
    theory.questions[11] = { ...theory.questions[6]! };
    expect(() => validateCourseAssessment(theory, TOPICS)).toThrow(/exactly 3 THEORY/);
  });

  it('refuses a topic that is not a module title', () => {
    const result = validAssessmentResult(TOPICS);
    result.questions[2]!.topic = 'Something else';
    expect(() => validateCourseAssessment(result, TOPICS)).toThrow(/Question 3: topic is not one of the topics/);
  });

  it('refuses a type outside the four allowed ones', () => {
    const result = validAssessmentResult(TOPICS);
    result.questions[7]!.type = 'CASE_STUDY';
    expect(() => validateCourseAssessment(result, TOPICS)).toThrow(/Question 8: type is not an allowed type/);
  });

  it('refuses a bad shape: no object, no list, an MCQ without four options, a written question without points', () => {
    expect(() => validateCourseAssessment('x', TOPICS)).toThrow(CourseAssessmentError);
    expect(() => validateCourseAssessment({ questions: 'x' }, TOPICS)).toThrow(/questions list/);
    const mcq = validAssessmentResult(TOPICS);
    mcq.questions[0]!.options = ['A', 'B'];
    expect(() => validateCourseAssessment(mcq, TOPICS)).toThrow(/Question 1: options must have exactly 4/);
    const written = validAssessmentResult(TOPICS);
    written.questions[6]!.expectedPoints = [];
    expect(() => validateCourseAssessment(written, TOPICS)).toThrow(/Question 7: expectedPoints/);
  });

  it('keeps the duration between 5 and 240 minutes', () => {
    const long = validAssessmentResult(TOPICS);
    for (const q of long.questions) q.minutes = 20;
    expect(validateCourseAssessment(long, TOPICS).durationMin).toBe(240);
  });
});
