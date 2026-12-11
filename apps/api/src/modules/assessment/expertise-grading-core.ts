import { Prisma } from '../../generated/prisma/client.js';
import type { ExpertiseSkillResultsService } from './expertise-skill-results.service.js';

/** The marks and, for written answers, the per-criterion grades of one answer. */
export type Grade = {
  marksAwarded: Prisma.Decimal;
  correct: boolean | null;
  criterionGrades?: Prisma.InputJsonValue;
};

export type WrittenToGrade = {
  position: number;
  questionId: string;
  question: string;
  answer: string;
  marks: number;
  rubric: unknown;
};

export type GradingPlan = {
  /** MCQ marks and zeros for skipped or empty answers. Written answers that need a grader are not here yet. */
  grades: Map<string, Grade>;
  /** The non-skipped written answers that only a grader can mark. */
  written: WrittenToGrade[];
};

export type LoadedGrading = {
  status: string;
  marksObtained: Prisma.Decimal | null;
  plan: GradingPlan;
};

/**
 * Reads what grading needs and splits it into the part the server marks itself (MCQ, skipped = 0) and the written answers.
 * Scoped by workspace. Returns null when the version does not exist in the workspace.
 */
export async function loadGrading(tx: Prisma.TransactionClient, workspaceId: string, id: string): Promise<LoadedGrading | null> {
  const version = await tx.expertiseVersion.findFirst({
    where: { id, workspaceId },
    select: {
      status: true,
      marksObtained: true,
      allocatedQuestions: {
        where: { question: { workspaceId } },
        orderBy: { position: 'asc' },
        select: {
          position: true,
          questionId: true,
          rubric: true,
          marks: true,
          question: {
            select: {
              type: true,
              text: true,
              questionOptions: { where: { workspaceId, isCorrect: true }, select: { id: true } },
            },
          },
        },
      },
      expertiseAnswers: {
        where: { workspaceId },
        select: { questionId: true, selectedOptionId: true, answerText: true, skipped: true },
      },
    },
  });
  if (!version) return null;
  const answers = new Map(version.expertiseAnswers.map((answer) => [answer.questionId, answer]));
  const grades = new Map<string, Grade>();
  const written: WrittenToGrade[] = [];
  for (const { questionId, position, marks, question, rubric } of version.allocatedQuestions) {
    const answer = answers.get(questionId);
    const zero = { marksAwarded: new Prisma.Decimal(0), correct: null };
    if (!answer || answer.skipped) {
      grades.set(questionId, zero);
    } else if (question.type === 'MCQ') {
      const correct = question.questionOptions.length === 1 && question.questionOptions[0].id === answer.selectedOptionId;
      grades.set(questionId, { marksAwarded: new Prisma.Decimal(correct ? marks : 0), correct });
    } else if (!answer.answerText?.trim()) {
      grades.set(questionId, zero);
    } else {
      written.push({ position, questionId, question: question.text, answer: answer.answerText, marks, rubric });
    }
  }
  return { status: version.status, marksObtained: version.marksObtained, plan: { grades, written } };
}

/**
 * The server part of grading, in the caller's transaction: totals, the conditional marksObtained write (SUBMITTED and still
 * ungraded), the per-answer updates and the skill results. `grades` must hold a grade for every allocated question.
 * Returns the skill result when this call published the grading, null when somebody else already had.
 */
export async function applyGrading(
  tx: Prisma.TransactionClient,
  skillResults: Pick<ExpertiseSkillResultsService, 'recordGrading'>,
  id: string,
  workspaceId: string,
  grades: Map<string, Grade>,
) {
  const marksObtained = [...grades.values()].reduce((sum, grade) => sum.plus(grade.marksAwarded), new Prisma.Decimal(0));
  const { count } = await tx.expertiseVersion.updateMany({
    where: { id, workspaceId, status: 'SUBMITTED', marksObtained: null },
    data: { marksObtained },
  });
  if (!count) return null;
  const batches = new Map<string, { grade: Grade; questionIds: string[] }>();
  for (const [questionId, grade] of grades) {
    const key = JSON.stringify(grade);
    const batch = batches.get(key);
    if (batch) batch.questionIds.push(questionId);
    else batches.set(key, { grade, questionIds: [questionId] });
  }
  for (const { questionIds, grade } of batches.values()) {
    const updated = await tx.expertiseAnswer.updateMany({
      where: { expertiseVersionId: id, workspaceId, questionId: { in: questionIds } },
      data: grade,
    });
    if (updated.count !== questionIds.length) throw new Error('A submitted answer row is missing.');
  }
  return skillResults.recordGrading(tx, id, workspaceId);
}
