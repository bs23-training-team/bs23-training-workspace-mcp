import { describe, expect, it } from 'vitest';
import { intakeTopics } from '../../../../src/modules/assessment/expertise-intake-topics.js';
import { planExpertiseQuestions } from '../../../../src/modules/assessment/expertise-question-plan.js';
import { parseIntake } from '../../../../src/modules/assessment/intake-input.js';

const answers = {
  q5: 'Can complete common tasks independently',
  q6: 'More than 6 months up to 1 year',
  q7: 'Within the past month',
};

// The predefined skills keep the order of the intake option list: SQL, Git, Docker, Testing.
/** No related areas, so every question is about a skill and the count of direct questions is the count of questions. */
function intakeOf(predefined: string[], typed: string[], lessConfident: string[] = []) {
  const ticked = typed.length ? [...predefined, 'Other'] : predefined;
  return parseIntake({
    q1: 'Have internship experience',
    q2: ['Other'],
    q2Other: ';',
    q3: ['Not sure yet'],
    q4: ticked,
    ...(typed.length ? { q4Other: typed.join(', ') } : {}),
    skillAnswers: Object.fromEntries(ticked.map((skill) => [skill, answers])),
    q8: ['Completed independent projects'],
    q9: 'A project',
    q10: lessConfident.length ? { skills: lessConfident } : 'Not sure yet',
  });
}

const order = (intake: ReturnType<typeof intakeOf>) => intakeTopics(intake).skills.map(({ name }) => name);
const covered = (intake: ReturnType<typeof intakeOf>, questions: number) =>
  new Set(planExpertiseQuestions(intake, 6 * questions + 12, questions).map((item) => item.topic));

describe('the order in which skills are covered', () => {
  it('takes the predefined and the typed skills one by one in turn', () => {
    expect(order(intakeOf(['SQL', 'Docker', 'Git'], ['Rust', 'Zig', 'Terraform']))).toEqual(['SQL', 'Rust', 'Git', 'Zig', 'Docker', 'Terraform']);
  });

  it('goes on with the other group when one is longer', () => {
    expect(order(intakeOf(['SQL', 'Docker', 'Git', 'Testing'], ['Rust']))).toEqual(['SQL', 'Rust', 'Git', 'Docker', 'Testing']);
    expect(order(intakeOf(['SQL'], ['Rust', 'Zig', 'Terraform']))).toEqual(['SQL', 'Rust', 'Zig', 'Terraform']);
  });

  it('keeps the old order when there are no typed skills', () => {
    expect(order(intakeOf(['SQL', 'Docker', 'Git'], []))).toEqual(['SQL', 'Git', 'Docker']);
  });

  it('keeps the order of the typed skills when there are no predefined ones', () => {
    const intake = parseIntake({
      q1: 'Have internship experience',
      q2: ['Web Development'],
      q3: ['Backend'],
      q4: ['Other'],
      q4Other: 'Rust; Zig, Terraform',
      skillAnswers: { Other: answers },
      q8: ['No projects yet'],
      q10: 'Not sure yet',
    });
    expect(order(intake)).toEqual(['Rust', 'Zig', 'Terraform']);
  });

  it('still puts the less confident skills first, typed ones after the predefined ones among them', () => {
    expect(order(intakeOf(['SQL', 'Docker', 'Git'], ['Rust', 'Zig'], ['Git']))).toEqual(['Git', 'SQL', 'Rust', 'Docker', 'Zig']);
    expect(order(intakeOf(['SQL', 'Docker'], ['Rust', 'Zig'], ['Other']))).toEqual(['Rust', 'Zig', 'SQL', 'Docker']);
    expect(order(intakeOf(['SQL', 'Docker', 'Git'], ['Rust', 'Zig'], ['Docker', 'Other']))).toEqual(['Docker', 'Rust', 'Zig', 'SQL', 'Git']);
  });

  it('is the same every time', () => {
    const intake = intakeOf(['SQL', 'Docker', 'Git'], ['Rust', 'Zig', 'Terraform'], ['Docker']);
    expect(order(intake)).toEqual(order(structuredClone(intake)));
    expect(planExpertiseQuestions(intake, 40, 6)).toEqual(planExpertiseQuestions(intake, 40, 6));
  });
});

describe('which skills get a question when there are few', () => {
  it('covers a typed skill with 7 skills and 6 questions, and leaves out exactly one skill', () => {
    const intake = intakeOf(['SQL', 'Docker', 'Git', 'Testing'], ['Rust', 'Zig', 'Terraform']);
    const topics = covered(intake, 6);
    expect(topics.size).toBe(6);
    expect(['Rust', 'Zig', 'Terraform'].every((name) => topics.has(name))).toBe(true);
    expect([...topics].filter((name) => !order(intake).includes(name))).toEqual([]);
    expect(order(intake).filter((name) => !topics.has(name))).toEqual(['Testing']);
  });

  it('leaves out a typed skill when the typed ones are the longer group, so it is not always a typed one that waits', () => {
    const intake = intakeOf(['SQL', 'Docker', 'Git'], ['Rust', 'Zig', 'Terraform', 'Elixir']);
    const left = order(intake).filter((name) => !covered(intake, 6).has(name));
    expect(left).toEqual(['Elixir']);
    const other = intakeOf(['SQL', 'Docker', 'Git', 'Testing'], ['Rust', 'Zig', 'Terraform']);
    expect(order(other).filter((name) => !covered(other, 6).has(name))).toEqual(['Testing']);
  });

  it('covers 2 of 3 predefined and 2 of 3 typed skills with 4 questions', () => {
    const intake = intakeOf(['SQL', 'Docker', 'Git'], ['Rust', 'Zig', 'Terraform']);
    expect(covered(intake, 4)).toEqual(new Set(['SQL', 'Rust', 'Git', 'Zig']));
  });

  it('covers every skill when there are enough questions', () => {
    const intake = intakeOf(['SQL', 'Docker', 'Git', 'Testing'], ['Rust', 'Zig', 'Terraform']);
    expect(covered(intake, 7)).toEqual(new Set(order(intake)));
  });
});
