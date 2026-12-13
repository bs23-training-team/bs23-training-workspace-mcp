import { describe, expect, it } from 'vitest';
import { abilities, durations, recencies } from './intake-input.js';
import { IntakeQuestionsService } from './intake-questions.service.js';

const input = {
  q1: 'Currently learning',
  q2: ['Web Development'],
  q3: ['Backend'],
  q4: ['JavaScript', 'SQL'],
};

describe('Step 1 question wording', () => {
  it('returns the standard Q5–Q7 set with the original options for every selected skill', () => {
    const result = new IntakeQuestionsService().generate({ ...input, userId: 'ignored', q9: 'ignored' });

    expect(result.questions.map(({ skill }) => skill)).toEqual(input.q4);
    for (const set of result.questions) {
      expect(set.questions.map(({ id }) => id)).toEqual(['q5', 'q6', 'q7']);
      expect(set.questions.map(({ options }) => options)).toEqual([abilities, durations, recencies]);
      expect(set.questions.map(({ text }) => text)).toEqual([
        `What can you do with ${set.skill}?`,
        `How long have you been learning or using ${set.skill}?`,
        `When did you last use ${set.skill}?`,
      ]);
    }
  });

  it('returns no questions when the no-skills option is selected', () => {
    expect(new IntakeQuestionsService().generate({ ...input, q4: ['I have not learned any of these yet'] })).toEqual({
      questions: [],
    });
  });
});
