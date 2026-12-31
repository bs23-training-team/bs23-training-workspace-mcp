import { describe, expect, it } from 'vitest';
import { candidateContextFor, intakeTopics } from '../../../../src/modules/assessment/expertise-intake-topics.js';
import { planExpertiseQuestions } from '../../../../src/modules/assessment/expertise-question-plan.js';
import { parseIntake } from '../../../../src/modules/assessment/intake-input.js';

const answers = {
  q5: 'Can complete common tasks independently',
  q6: 'More than 6 months up to 1 year',
  q7: 'Within the past month',
};
const forOther = { q5: 'Understand the basics', q6: 'Less than 1 month', q7: 'Have studied it but never used it' };

function intakeOf(typed: string, ticked: string[] = ['SQL']) {
  return parseIntake({
    q1: 'Have professional work experience',
    q2: ['Web Development'],
    q3: ['Backend'],
    q4: [...ticked, 'Other'],
    q4Other: typed,
    skillAnswers: { ...Object.fromEntries(ticked.map((skill) => [skill, answers])), Other: forOther },
    q8: ['Worked on team projects'],
    q9: 'A project',
    q10: 'Not sure yet',
  });
}
const names = (intake: ReturnType<typeof intakeOf>) => intakeTopics(intake).skills.map(({ name }) => name);

describe('a typed name that equals a predefined skill', () => {
  it.each([
    ['react', 'React'],
    ['REACT', 'React'],
    ['REACT ', 'React'],
    ['  rEaCt  ', 'React'],
    ['node.js', 'Node.js'],
    ['NODE.JS', 'Node.js'],
    ['next.js', 'Next.js'],
    ['typescript', 'TypeScript'],
    ['postgresql', 'PostgreSQL'],
    ['html  &   css', 'HTML & CSS'],
    ['ＲＥＡＣＴ', 'React'],
  ])('"%s" becomes the predefined spelling "%s"', (typed, spelling) => {
    expect(names(intakeOf(typed))).toEqual(['SQL', spelling]);
  });

  it('is written once when it is typed twice in different spellings', () => {
    expect(names(intakeOf('react, React; REACT'))).toEqual(['SQL', 'React']);
  });

  it('keeps a custom name as it was typed', () => {
    expect(names(intakeOf('Rust'))).toEqual(['SQL', 'Rust']);
    expect(names(intakeOf('rust, react, Zig'))).toEqual(['SQL', 'rust', 'React', 'Zig']);
  });

  it('is dropped as a repeat when the predefined skill is ticked', () => {
    expect(names(intakeOf('react, Rust', ['SQL', 'React']))).toEqual(['React', 'Rust', 'SQL']);
    expect(names(intakeOf('REACT', ['React']))).toEqual(['React']);
  });

  it('uses the answers given for Other when it is not ticked', () => {
    const profile = (name: string) => intakeTopics(intakeOf('react')).skills.find((skill) => skill.name === name)?.profile;
    expect(profile('React')).toBe(0);
    expect(profile('SQL')).toBe(3);
  });

  it('is the predefined spelling in the plan and in the context for the agent', () => {
    const intake = intakeOf('react, Rust');
    const topics = new Set(planExpertiseQuestions(intake, 120, 40).map((item) => item.topic));
    expect(topics.has('React')).toBe(true);
    expect(topics.has('react')).toBe(false);
    expect(candidateContextFor(intake).skills).toEqual(['SQL', 'React', 'Rust']);
  });

  it('does not change what is typed for the other lists', () => {
    const intake = parseIntake({
      q1: 'Currently learning',
      q2: ['Other'],
      q2Other: 'react',
      q3: ['Other'],
      q3Other: 'node.js',
      q4: ['SQL'],
      skillAnswers: { SQL: answers },
      q8: ['No projects yet'],
      q10: 'Not sure yet',
    });
    expect(intakeTopics(intake).interests).toEqual(['react']);
    expect(intakeTopics(intake).roles).toEqual(['node.js']);
  });
});
