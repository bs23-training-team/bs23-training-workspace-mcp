import type {
  ExpertiseQuestionCategory,
  QuestionLevel,
  QuestionType,
} from '../../generated/prisma/enums.js';
import { intakeTopics, type Intake, type IntakeSkill } from './expertise-intake-topics.js';
import { levelFor, type Profile } from './expertise-levels.js';

type Topic = { topic: string; level: QuestionLevel; kind: QuestionKind };
/** 'direct': about the person's own skills. 'related': about an area around them (roles, interests, project skills). */
export type QuestionKind = 'direct' | 'related';
type Section = {
  category: ExpertiseQuestionCategory;
  estimatedMinutes: number;
  formats: readonly QuestionType[];
};
export type PlannedQuestion = Section &
  Topic & { position: number; marks: number };

const sections: Section[] = [
  { category: 'THEORY', estimatedMinutes: 1, formats: ['MCQ'] },
  { category: 'ANALYSIS', estimatedMinutes: 2, formats: ['MCQ'] },
  {
    category: 'PROBLEM_SOLVING',
    estimatedMinutes: 4,
    formats: ['MCQ', 'SHORT'],
  },
  { category: 'PSEUDOCODE', estimatedMinutes: 5, formats: ['MCQ', 'SHORT'] },
];

const DIRECT_SHARE_TENTHS = 7;
const fallbackTopic = 'Programming fundamentals';

/** The i-th pick of `count` things in a stable round robin. Every block of `count` picks uses each thing once; from 3 things on the order
 *  turns by one step in each block, so a thing does not always meet the same category of the cycle. */
function pick(index: number, count: number): number {
  const block = Math.floor(index / count);
  return (index + (count >= 3 ? block : 0)) % count;
}

function directTopics(skills: IntakeSkill[], count: number): Topic[] {
  const seen = Array.from({ length: skills.length }, () => 0);
  return Array.from({ length: count }, (_, index) => {
    const place = pick(index, skills.length);
    const skill = skills[place];
    const occurrence = seen[place]++;
    return { topic: skill.name, kind: 'direct', level: levelFor(skill.profile, occurrence, skill.diagnostic, place) };
  });
}

function relatedTopics(areas: string[], profile: Profile, count: number, level?: QuestionLevel): Topic[] {
  const seen = Array.from({ length: areas.length }, () => 0);
  return Array.from({ length: count }, (_, index) => {
    const place = pick(index, areas.length);
    const occurrence = seen[place]++;
    return { topic: areas[place], kind: 'related', level: level ?? levelFor(profile, occurrence, false, place) };
  });
}

/**
 * The topic, level and kind of each of the n questions. About 70 percent are direct (round(0.7 x n)) and the rest are related, so n is kept.
 * Related questions are spread evenly between the direct ones, so every batch of the plan has both.
 */
function topicsFor(intake: Intake, count: number): Topic[] {
  const { skills, related, overall } = intakeTopics(intake);
  if (!skills.length) {
    if (!related.length) return Array.from({ length: count }, () => ({ topic: fallbackTopic, kind: 'direct', level: 'BEGINNER' }));
    return relatedTopics(related, overall, count, 'BEGINNER');
  }
  const directCount = related.length ? Math.floor((DIRECT_SHARE_TENTHS * count + 5) / 10) : count;
  const direct = directTopics(skills, directCount);
  const around = relatedTopics(related, overall, count - directCount);
  const topics: Topic[] = [];
  let nextDirect = 0;
  let nextRelated = 0;
  for (let index = 0; index < count; index++) {
    const placed = Math.floor((index * around.length) / count);
    const placedAfter = Math.floor(((index + 1) * around.length) / count);
    topics.push(placedAfter > placed ? around[nextRelated++] : direct[nextDirect++]);
  }
  return topics;
}

export function planExpertiseQuestions(
  intake: Intake,
  durationMin: number,
  totalMarks: number,
): PlannedQuestion[] {
  const slots: Section[] = [];
  let remainingMinutes = durationMin;
  // No fixed count: the question count comes from the minutes through the category cycle (1+2+4+5 = 12 minutes for 4 questions,
  // 3 minutes a question on average). The only other limit is one whole mark per question, so the marks can always be split.
  const maxQuestions = totalMarks;
  while (remainingMinutes > 0 && slots.length < maxQuestions) {
    let added = false;
    for (const section of sections) {
      if (slots.length === maxQuestions) break;
      if (section.estimatedMinutes <= remainingMinutes) {
        slots.push(section);
        remainingMinutes -= section.estimatedMinutes;
        added = true;
      }
    }
    if (!added) break;
  }

  const marksPerQuestion = Math.floor(totalMarks / slots.length);
  const remainder = totalMarks % slots.length;
  const topics = topicsFor(intake, slots.length);
  return slots.map((section, index) => ({
    ...section,
    ...topics[index],
    position: index + 1,
    marks: marksPerQuestion + (index < remainder ? 1 : 0),
  }));
}
