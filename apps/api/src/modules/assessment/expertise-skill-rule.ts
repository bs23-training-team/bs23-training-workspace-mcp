import { Prisma } from '../../generated/prisma/client.js';
import type { SkillStatus } from '../../generated/prisma/enums.js';
import type { SkillResults } from './expertise-skill-results.service.js';

const comments = {
  maintain: 'Maintain this strength with regular practice.',
  apply: 'Build on this strength by applying it in a small project.',
  review: 'Review the fundamentals and work through a guided example.',
  practice: 'Practise a focused exercise and check your reasoning afterward.',
  sample: 'Try an assessment question to establish a baseline.',
};

type Comment = keyof typeof comments;
type SkillResult = SkillResults['skills'][number];
type ReportItem = SkillResult & { comment: string };

/** A STRONG skill at 90% or more is ready to be applied; a lower one is kept up. The percentage is 0 to 100. */
const APPLY_FROM_PERCENT = 90;

/** F4 as a server rule (no AI): the comment follows the saved status. */
export function commentFor(skill: Pick<SkillResult, 'status' | 'percentage'>): Comment {
  const status: SkillStatus = skill.status;
  if (status === 'STRONG') return (skill.percentage ?? 0) >= APPLY_FROM_PERCENT ? 'apply' : 'maintain';
  if (status === 'DEVELOPING') return 'practice';
  if (status === 'NEEDS_REVISION') return 'review';
  return 'sample';
}

/** The analysis stored on the ExpertiseVersion: skills grouped by status, each with its comment. */
export function buildRuleAnalysis({ marksObtained, totalMarks, skills }: Pick<SkillResults, 'marksObtained' | 'totalMarks' | 'skills'>) {
  const strengths: ReportItem[] = [];
  const practice: ReportItem[] = [];
  const notAssessed: ReportItem[] = [];
  for (const skill of skills) {
    const item = { ...skill, comment: comments[commentFor(skill)] };
    if (skill.status === 'STRONG') strengths.push(item);
    else if (skill.status === 'NOT_ASSESSED') notAssessed.push(item);
    else practice.push(item);
  }
  return { marksObtained, totalMarks, strengths, practice, notAssessed };
}

/** Writes the analysis once (graded, not analysed yet). Returns whether this call wrote it. */
export async function writeRuleAnalysis(
  tx: Prisma.TransactionClient,
  id: string,
  workspaceId: string,
  results: Pick<SkillResults, 'marksObtained' | 'totalMarks' | 'skills'>,
) {
  const { count } = await tx.expertiseVersion.updateMany({
    where: { id, workspaceId, status: 'SUBMITTED', marksObtained: { not: null }, analysis: { equals: Prisma.AnyNull }, analysedAt: null },
    data: { analysis: buildRuleAnalysis(results), analysedAt: new Date() },
  });
  return count > 0;
}
