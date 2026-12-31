import { describe, expect, it } from 'vitest';
import {
  LEVEL_LADDERS,
  PROFILE_FROM_RAW_MAX,
  answerScores,
  experienceScore,
  levelFor,
  overallProfile,
  projectScore,
  skillProfile,
  type Profile,
} from '../../../../src/modules/assessment/expertise-levels.js';
import { intakeTopics } from '../../../../src/modules/assessment/expertise-intake-topics.js';
import { abilities, durations, intakeFormOptions, parseIntake, recencies } from '../../../../src/modules/assessment/intake-input.js';

const lowest = { q5: abilities[0], q6: durations[0], q7: recencies[3] };
const highest = { q5: abilities[3], q6: durations[3], q7: recencies[0] };
const professional = 'Have professional work experience';
const teamProjects = ['Worked on team projects'];

describe('answer scores (every option)', () => {
  it.each(abilities.map((value, index) => [value, index]))('Q5 "%s" measures proficiency %i', (q5, proficiency) => {
    expect(answerScores({ ...lowest, q5 }).proficiency).toBe(proficiency);
  });
  it.each(durations.map((value, index) => [value, index]))('Q6 "%s" measures duration %i', (q6, duration) => {
    expect(answerScores({ ...lowest, q6 }).duration).toBe(duration);
  });
  it.each([
    [recencies[0], 3],
    [recencies[1], 2],
    [recencies[2], 1],
    [recencies[3], 0],
  ])('Q7 "%s" measures recency %i', (q7, recency) => {
    expect(answerScores({ ...lowest, q7 }).recency).toBe(recency);
  });
  it.each(intakeFormOptions.q1.map((value, index) => [value, index]))('Q1 "%s" is experience %i', (q1, score) => {
    expect(experienceScore(q1)).toBe(score);
  });
  it.each(intakeFormOptions.q8.map((value, index) => [value, index]))('Q8 "%s" is project score %i', (q8, score) => {
    expect(projectScore([q8])).toBe(score);
  });
  it('counts the highest project answer, and an empty answer as none', () => {
    expect(projectScore(['Followed tutorials', 'Worked on team projects'])).toBe(3);
    expect(projectScore([])).toBe(0);
  });
  it('weighs what the person can do twice as much as how long or how recently', () => {
    expect(answerScores(lowest).raw).toBe(0);
    expect(answerScores(highest).raw).toBe(12);
    expect(answerScores({ ...lowest, q5: abilities[3] }).raw).toBe(6);
    expect(answerScores({ ...lowest, q6: durations[3], q7: recencies[0] }).raw).toBe(6);
  });
});

describe('skill profile', () => {
  const rawProfiles: [number, Profile][] = [[0, 0], [1, 0], [2, 0], [3, 1], [4, 1], [5, 1], [6, 2], [7, 2], [8, 2], [9, 3], [10, 3], [11, 3], [12, 3]];
  it.each(rawProfiles)('a raw score of %i is profile %i', (raw, expected) => {
    const first = PROFILE_FROM_RAW_MAX.findIndex((max) => raw <= max);
    expect(first).toBe(expected);
  });

  it('is 0 when everything is at the lowest, and 3 when everything is at the highest', () => {
    expect(skillProfile(lowest, professional, teamProjects)).toBe(0);
    expect(skillProfile(highest, professional, teamProjects)).toBe(3);
  });

  it('follows the answers when they are mixed', () => {
    expect(skillProfile({ q5: abilities[1], q6: durations[1], q7: recencies[1] }, professional, teamProjects)).toBe(1);
    expect(skillProfile({ q5: abilities[2], q6: durations[2], q7: recencies[1] }, professional, teamProjects)).toBe(2);
    expect(skillProfile({ q5: abilities[3], q6: durations[0], q7: recencies[3] }, professional, teamProjects)).toBe(2);
    expect(skillProfile({ q5: abilities[0], q6: durations[3], q7: recencies[0] }, professional, teamProjects)).toBe(1);
    expect(skillProfile({ q5: abilities[1], q6: durations[3], q7: recencies[0] }, professional, teamProjects)).toBe(2);
    expect(skillProfile({ q5: abilities[2], q6: durations[3], q7: recencies[0] }, professional, teamProjects)).toBe(3);
  });

  it('limits claims that do not fit the experience or the projects', () => {
    expect(skillProfile(highest, 'Complete beginner', teamProjects)).toBe(1);
    expect(skillProfile(highest, 'Currently learning', teamProjects)).toBe(2);
    expect(skillProfile(highest, 'Have internship experience', teamProjects)).toBe(3);
    expect(skillProfile(highest, professional, ['No projects yet'])).toBe(2);
    expect(skillProfile(highest, professional, ['Followed tutorials'])).toBe(3);
  });

  it('is deterministic and never above 3 or below 0 for any combination of options', () => {
    for (const q5 of abilities) {
      for (const q6 of durations) {
        for (const q7 of recencies) {
          for (const q1 of intakeFormOptions.q1) {
            const profile = skillProfile({ q5, q6, q7 }, q1, teamProjects);
            expect([0, 1, 2, 3]).toContain(profile);
            expect(skillProfile({ q5, q6, q7 }, q1, teamProjects)).toBe(profile);
          }
        }
      }
    }
  });

  it('treats an unknown value as the lowest score instead of failing (an old record)', () => {
    expect(answerScores({ q5: 'old wording', q6: 'old wording', q7: 'old wording' })).toMatchObject({ proficiency: 0, duration: 0, recency: 3 });
  });
});

describe('overall profile', () => {
  it('is the rounded average of the skills', () => {
    expect(overallProfile([0, 0, 0], professional, teamProjects)).toBe(0);
    expect(overallProfile([3, 3], professional, teamProjects)).toBe(3);
    expect(overallProfile([1, 2], professional, teamProjects)).toBe(2);
    expect(overallProfile([0, 1, 1], professional, teamProjects)).toBe(1);
    expect(overallProfile([0, 3], professional, teamProjects)).toBe(2);
  });
  it.each([
    ['Complete beginner', ['No projects yet'], 0],
    ['Currently learning', ['Followed tutorials'], 0],
    ['Currently learning', ['Completed independent projects'], 1],
    ['Have completed personal projects', ['Followed tutorials'], 1],
    ['Have completed personal projects', teamProjects, 2],
    ['Have internship experience', ['Followed tutorials'], 2],
    ['Have internship experience', teamProjects, 3],
    [professional, ['No projects yet'], 2],
    [professional, teamProjects, 3],
  ])('with no skills, %s and %j give profile %i', (q1, q8, expected) => {
    expect(overallProfile([], q1, q8)).toBe(expected);
  });
});

describe('level ladders', () => {
  const count = (ladder: readonly string[], level: string) => ladder.filter((item) => item === level).length;

  it('give a beginner mostly Beginner and some Intermediate, never Advanced', () => {
    const ladder = LEVEL_LADDERS[0];
    expect(count(ladder, 'BEGINNER')).toBeGreaterThan(ladder.length / 2);
    expect(count(ladder, 'INTERMEDIATE')).toBeGreaterThan(0);
    expect(count(ladder, 'ADVANCED')).toBe(0);
  });
  it('give a developing person Beginner and Intermediate questions', () => {
    expect(new Set(LEVEL_LADDERS[1])).toEqual(new Set(['BEGINNER', 'INTERMEDIATE']));
  });
  it.each([2, 3] as const)('give an experienced profile %i all three levels, not Advanced only', (profile) => {
    const ladder = LEVEL_LADDERS[profile];
    expect(new Set(ladder)).toEqual(new Set(['BEGINNER', 'INTERMEDIATE', 'ADVANCED']));
    expect(count(ladder, 'ADVANCED')).toBeLessThan(ladder.length);
  });
  it('get harder with the profile', () => {
    const rank = { BEGINNER: 0, INTERMEDIATE: 1, ADVANCED: 2 } as const;
    const mean = (profile: Profile) => LEVEL_LADDERS[profile].reduce((sum, level) => sum + rank[level], 0) / LEVEL_LADDERS[profile].length;
    expect(mean(0)).toBeLessThan(mean(1));
    expect(mean(1)).toBeLessThan(mean(2));
    expect(mean(2)).toBeLessThan(mean(3));
  });

  it('repeat, and an offset starts another skill at another step', () => {
    const ladder = LEVEL_LADDERS[2];
    expect(Array.from({ length: 8 }, (_, index) => levelFor(2, index, false))).toEqual([...ladder, ...ladder]);
    expect(levelFor(2, 0, false, 1)).toBe(ladder[1]);
  });

  it('start a less confident skill with one easy diagnostic question and then go on with the ladder', () => {
    expect(levelFor(3, 0, true)).toBe('BEGINNER');
    expect(levelFor(3, 1, true)).toBe(LEVEL_LADDERS[3][0]);
    expect(levelFor(3, 2, true)).toBe(LEVEL_LADDERS[3][1]);
    expect(levelFor(0, 0, true)).toBe('BEGINNER');
  });
});

describe('levels in the plan inputs', () => {
  const base = { q1: professional, q2: ['Web Development'], q3: ['Backend'], q8: teamProjects, q9: 'A project' };

  it('covers an intake with nothing answered about skills', () => {
    const intake = parseIntake({ ...base, q4: ['I have not learned any of these yet'], q10: 'Not sure yet' });
    expect(intakeTopics(intake).skills).toEqual([]);
    expect(intakeTopics(intake).overall).toBe(3);
  });

  it('covers everything at the lowest and everything at the highest', () => {
    const low = parseIntake({ ...base, q1: 'Complete beginner', q8: ['No projects yet'], q9: undefined, q4: ['SQL', 'Git'], skillAnswers: { SQL: lowest, Git: lowest }, q10: 'Not sure yet' });
    expect(intakeTopics(low).skills.map(({ profile }) => profile)).toEqual([0, 0]);
    const high = parseIntake({ ...base, q4: ['SQL', 'Git'], skillAnswers: { SQL: highest, Git: highest }, q10: 'Not sure yet' });
    expect(intakeTopics(high).skills.map(({ profile }) => profile)).toEqual([3, 3]);
    expect(intakeTopics(high).overall).toBe(3);
  });

  it('puts a less confident skill first and marks it for a diagnostic question', () => {
    const intake = parseIntake({ ...base, q4: ['SQL', 'Git'], skillAnswers: { SQL: highest, Git: highest }, q10: { skills: ['Git'] } });
    expect(intakeTopics(intake).skills.map(({ name, diagnostic }) => [name, diagnostic])).toEqual([['Git', true], ['SQL', false]]);
  });

  it('applies a less confident Other to every typed skill', () => {
    const intake = parseIntake({
      ...base,
      q4: ['SQL', 'Other'],
      q4Other: 'Rust, Zig',
      skillAnswers: { SQL: highest, Other: lowest },
      q10: { skills: ['Other'] },
    });
    expect(intakeTopics(intake).skills.map(({ name, profile, diagnostic }) => [name, profile, diagnostic])).toEqual([
      ['Rust', 0, true],
      ['Zig', 0, true],
      ['SQL', 3, false],
    ]);
  });

  it('reads an old record (no q9Other, nothing typed for Other) the same way as before', () => {
    const old = {
      q1: 'Currently learning',
      q2: ['Other'],
      q3: ['Backend'],
      q4: ['SQL', 'Other'],
      q4Other: 'Elixir',
      q2Other: 'Robotics',
      skillAnswers: { SQL: lowest, Other: lowest },
      q8: ['No projects yet'],
      q10: 'Not sure yet',
    };
    const intake = parseIntake(old, 'stored');
    expect(intakeTopics(intake).skills.map(({ name }) => name)).toEqual(['SQL', 'Elixir']);
    expect(intakeTopics(intake).related).toEqual(['HTTP APIs', 'Data validation', 'Robotics']);
  });
});
