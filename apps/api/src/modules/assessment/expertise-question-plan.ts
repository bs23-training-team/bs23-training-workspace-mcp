import type {
  ExpertiseQuestionCategory,
  QuestionLevel,
  QuestionType,
} from '../../generated/prisma/enums.js';
import { abilities, parseIntake } from './intake-input.js';

type Topic = { topic: string; level: QuestionLevel };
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

const roleTopics: Record<string, string[]> = {
  Frontend: ['Web accessibility', 'Browser events'],
  Backend: ['HTTP APIs', 'Data validation'],
  'Full Stack': ['HTTP APIs', 'Browser events'],
  'Software Engineer': ['Algorithms', 'Debugging'],
  QA: ['Test design', 'Boundary cases'],
  DevOps: ['CI/CD', 'Deployment troubleshooting'],
};

function assessmentTopics(intake: ReturnType<typeof parseIntake>): Topic[] {
  const skills = intake.q4.filter(
    (skill) => skill !== 'Other' && intake.skillAnswers[skill],
  );
  const lowConfidence = intake.q10 === 'Not sure yet' ? [] : intake.q10.skills;
  const weak = skills.filter(
    (skill) =>
      lowConfidence.includes(skill) ||
      intake.skillAnswers[skill].q5 === abilities[0],
  );
  const familiar = skills.filter((skill) => !weak.includes(skill));
  const selectedSkills = new Set(skills);
  const adjacent = [
    ...new Set(intake.q3.flatMap((role) => roleTopics[role] ?? [])),
  ].filter((topic) => !selectedSkills.has(topic));
  const topics: Topic[] = [];
  for (
    let index = 0;
    index < Math.max(weak.length, familiar.length, adjacent.length);
    index++
  ) {
    const weakSkill = weak[index];
    const familiarSkill = familiar[index];
    const adjacentTopic = adjacent[index];
    if (weakSkill) topics.push({ topic: weakSkill, level: 'BEGINNER' });
    if (familiarSkill) {
      topics.push({
        topic: familiarSkill,
        level:
          intake.skillAnswers[familiarSkill].q5 === abilities[3]
            ? 'ADVANCED'
            : 'INTERMEDIATE',
      });
    }
    if (adjacentTopic) topics.push({ topic: adjacentTopic, level: 'BEGINNER' });
  }
  return topics.length
    ? topics
    : [{ topic: 'Programming fundamentals', level: 'BEGINNER' }];
}

export function planExpertiseQuestions(
  intake: ReturnType<typeof parseIntake>,
  durationMin: number,
  totalMarks: number,
): PlannedQuestion[] {
  const topics = assessmentTopics(intake);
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
  return slots.map((section, index) => ({
    ...section,
    ...topics[index % topics.length],
    position: index + 1,
    marks: marksPerQuestion + (index < remainder ? 1 : 0),
  }));
}
