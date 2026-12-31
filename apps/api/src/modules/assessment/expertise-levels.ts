import type { QuestionLevel } from '../../generated/prisma/enums.js';
import { abilities, durations, intakeFormOptions, recencies } from './intake-input.js';

/**
 * How the intake answers become question levels. Deterministic and server-side: the same answers always give the same levels.
 *
 * Scores (0 is the lowest, 3 the highest). Each one is the position of the answer in the intake option list:
 *   Q5 proficiency (what the person can do):  basics 0, with guidance 1, common tasks independently 2, complex tasks 3
 *   Q6 duration (how long they used it):      under 1 month 0, 1-6 months 1, 6 months to 1 year 2, over 1 year 3
 *   Q7 recency (how recently):                studied but never used 0, over 6 months ago 1, 1-6 months ago 2, within the past month 3
 *   Q1 experience (0-4):                      complete beginner 0, currently learning 1, personal projects 2, internship 3, professional 4
 *   Q8 projects (0-3):                        none 0, tutorials 1, independent 2, team projects 3
 *
 * A skill's raw score is 2 x Q5 + Q6 + Q7 (0 to 12), so what the person can do counts twice as much as how long or how recently.
 * Raw 0-2 is profile 0, 3-5 is profile 1, 6-8 is profile 2 and 9-12 is profile 3. Two claims that do not fit together are limited:
 * a person who only understands the basics (Q5) is at most profile 1 and one who works with guidance at most profile 2,
 * a complete beginner (Q1) is at most profile 1, a person who is currently learning is at most profile 2, and a person with no projects (Q8) is at most profile 2.
 * These answers are claims. They only choose which levels the questions have. The result is calculated from the marks of the answers.
 */
export type Profile = 0 | 1 | 2 | 3;

export const PROFILE_FROM_RAW_MAX: readonly number[] = [2, 5, 8, 12];

/** The levels of the questions of one profile, in order. The sequence repeats, so one person gets questions of different levels. */
export const LEVEL_LADDERS: Record<Profile, readonly QuestionLevel[]> = {
  0: ['BEGINNER', 'BEGINNER', 'INTERMEDIATE'],
  1: ['BEGINNER', 'INTERMEDIATE'],
  2: ['INTERMEDIATE', 'BEGINNER', 'ADVANCED', 'INTERMEDIATE'],
  3: ['ADVANCED', 'INTERMEDIATE', 'ADVANCED', 'BEGINNER', 'ADVANCED', 'INTERMEDIATE'],
};

type SkillAnswers = { q5: string; q6: string; q7: string };

function position(options: readonly string[], value: string): number {
  return Math.max(0, options.indexOf(value));
}

export function answerScores(answers: SkillAnswers) {
  const proficiency = position(abilities, answers.q5);
  const duration = position(durations, answers.q6);
  // The option list runs from the most recent to the least recent use.
  const recency = recencies.length - 1 - position(recencies, answers.q7);
  return { proficiency, duration, recency, raw: 2 * proficiency + duration + recency };
}

export function experienceScore(q1: string): number {
  return position(intakeFormOptions.q1, q1);
}

export function projectScore(q8: readonly string[]): number {
  return Math.max(0, ...q8.map((answer) => position(intakeFormOptions.q8, answer)));
}

function cap(profile: number, max: number): Profile {
  return Math.min(profile, max) as Profile;
}

function fromRaw(raw: number): Profile {
  return PROFILE_FROM_RAW_MAX.findIndex((max) => raw <= max) as Profile;
}

/** The profile of one skill from its Q5, Q6 and Q7 answers, limited by Q1 and Q8. */
export function skillProfile(answers: SkillAnswers, q1: string, q8: readonly string[]): Profile {
  const { raw, proficiency } = answerScores(answers);
  // Long and recent use does not lift a person who says they only understand the basics above profile 1 (guidance: 2).
  let profile = cap(fromRaw(raw), proficiency + 1);
  const experience = experienceScore(q1);
  if (experience === 0) profile = cap(profile, 1);
  else if (experience === 1) profile = cap(profile, 2);
  if (projectScore(q8) === 0) profile = cap(profile, 2);
  return profile;
}

/** The profile of the person for the questions about related areas: the average of the skills, or Q1 and Q8 when no skill was answered. */
export function overallProfile(skillProfiles: readonly Profile[], q1: string, q8: readonly string[]): Profile {
  if (skillProfiles.length) {
    const sum = skillProfiles.reduce<number>((total, profile) => total + profile, 0);
    return Math.floor((2 * sum + skillProfiles.length) / (2 * skillProfiles.length)) as Profile;
  }
  const base = [0, 0, 1, 2, 2][experienceScore(q1)] ?? 0;
  return cap(base + (projectScore(q8) >= 2 ? 1 : 0), 3);
}

/**
 * The level of the `occurrence`-th question (from 0) about a skill. A skill the person is less confident about (Q10) starts with
 * one easy diagnostic question, and its ladder goes on after that. `offset` (the place of the skill in the list) starts the ladders of
 * different skills at different steps, so the questions of one stretch of the plan do not all have the same level.
 */
export function levelFor(profile: Profile, occurrence: number, diagnostic: boolean, offset = 0): QuestionLevel {
  if (diagnostic && occurrence === 0) return 'BEGINNER';
  const ladder = LEVEL_LADDERS[profile];
  return ladder[((diagnostic ? occurrence - 1 : occurrence) + offset) % ladder.length];
}
