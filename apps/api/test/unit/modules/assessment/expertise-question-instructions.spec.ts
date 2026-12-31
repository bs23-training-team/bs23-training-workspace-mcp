import { describe, expect, it } from 'vitest';
import { QUESTION_SET_INSTRUCTIONS } from '../../../../src/modules/assessment/expertise-question-instructions.js';

describe('QUESTION_SET_INSTRUCTIONS', () => {
  it('tells the agent to put code in a fenced block inside the question text and to keep options plain', () => {
    const line = QUESTION_SET_INSTRUCTIONS.find((item) => item.includes('fenced block'));
    expect(line).toBeDefined();
    expect(line).toContain('three backticks');
    expect(line).toMatch(/language name/);
    expect(line).toMatch(/question text/);
    expect(line).toMatch(/Options stay plain text/);
  });

  it('keeps the earlier rules', () => {
    const text = QUESTION_SET_INSTRUCTIONS.join('\n');
    expect(text).toMatch(/exactly four distinct plausible strings/);
    expect(text).toMatch(/rubric/);
    expect(text).toMatch(/Keep solutions, grading criteria and answer hints out of question text/);
  });
});
