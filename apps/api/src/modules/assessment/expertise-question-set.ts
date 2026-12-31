import { randomUUID } from 'node:crypto';
import { isAssessmentMinutes } from '@bs23/contracts';
import type { Prisma } from '../../generated/prisma/client.js';
import { AiTaskRejection } from '../ai-tasks/ai-task.types.js';
import { needsRetakeIntake, parseIntake } from './intake-input.js';
import { planExpertiseQuestions, type PlannedQuestion } from './expertise-question-plan.js';
import type { validateExpertiseQuestions } from './expertise-question-output.js';

type Db = Pick<Prisma.TransactionClient, 'expertiseVersion' | 'skill' | 'question' | 'questionOption' | 'expertiseQuestion'>;

/** The version a question set can be written for, and what the plan needs. `userId` stays inside the server. */
export type ReadyAssessment = {
  id: string;
  workspaceId: string;
  userId: string;
  status: 'READY_TO_START';
  durationMin: number;
  totalMarks: number;
  intake: unknown;
};

export const NOT_READY_MESSAGE = 'The assessment is not ready for a question set (missing, started, already has questions, or changed).';

/**
 * Loads the assessment of an AI task and checks that a question set can still be written for it. Always scoped by workspace.
 * Returns null when it cannot: the version is missing, the user is archived, it is not READY_TO_START, it has started,
 * it has questions already, or a retake still waits for its "About you".
 */
export async function loadReadyAssessment(db: Pick<Db, 'expertiseVersion'>, workspaceId: string, id: string): Promise<ReadyAssessment | null> {
  const row = await db.expertiseVersion.findFirst({
    where: { id, workspaceId, user: { workspaceId, archivedAt: null } },
    select: {
      id: true,
      userId: true,
      status: true,
      retakeRequestId: true,
      questionsGeneratedAt: true,
      intake: true,
      durationMin: true,
      totalMarks: true,
      startedAt: true,
      _count: { select: { allocatedQuestions: true } },
    },
  });
  if (
    !row ||
    row.status !== 'READY_TO_START' ||
    row.startedAt !== null ||
    row.questionsGeneratedAt !== null ||
    row._count.allocatedQuestions > 0 ||
    row.intake === null ||
    needsRetakeIntake(row) ||
    !isAssessmentMinutes(row.durationMin) ||
    row.totalMarks === null ||
    row.totalMarks < 1 ||
    row.totalMarks > 1000
  ) {
    return null;
  }
  return {
    id: row.id,
    workspaceId,
    userId: row.userId,
    status: 'READY_TO_START',
    durationMin: row.durationMin,
    totalMarks: row.totalMarks,
    intake: row.intake,
  };
}

/** The plan only: topics, categories, levels, marks and minutes. Nothing about the person. */
export function planFor(assessment: ReadyAssessment): PlannedQuestion[] {
  return planExpertiseQuestions(parseIntake(assessment.intake, 'stored'), assessment.durationMin, assessment.totalMarks);
}

/**
 * Writes a validated question set inside the caller's transaction (no nested $transaction). A conditional write claims the
 * assessment only while it is still ready and has no questions. Refuses with a fatal AiTaskRejection when it no longer is.
 */
export async function persistExpertiseQuestionSet(
  tx: Db,
  assessment: ReadyAssessment,
  plan: PlannedQuestion[],
  generated: ReturnType<typeof validateExpertiseQuestions>,
): Promise<{ questionCount: number }> {
  const { id, workspaceId, userId } = assessment;
  const ready = {
    id,
    workspaceId,
    userId,
    user: { workspaceId, archivedAt: null },
    status: assessment.status,
    startedAt: null,
    durationMin: assessment.durationMin,
    totalMarks: assessment.totalMarks,
  };
  const { count } = await tx.expertiseVersion.updateMany({
    where: { ...ready, questionsGeneratedAt: null },
    data: { questionsGeneratedAt: new Date() },
  });
  if (!count) throw new AiTaskRejection('target_not_ready', NOT_READY_MESSAGE, true);

  const skills = await tx.skill.findMany({
    where: { workspaceId, isActive: true, name: { in: plan.map(({ topic }) => topic) } },
    select: { id: true, name: true },
  });
  const skillIds = new Map(skills.map((skill) => [skill.name, skill.id]));
  const questions = generated.map((question) => ({ ...question, questionId: randomUUID() }));
  await tx.question.createMany({
    data: questions.map(({ questionId, topic, type, text, level }) => ({
      id: questionId,
      workspaceId,
      skillId: skillIds.get(topic),
      type,
      text,
      level,
    })),
  });
  const options = questions.flatMap((question) =>
    question.type === 'MCQ'
      ? question.options.map((text, index) => ({
          workspaceId,
          questionId: question.questionId,
          order: index + 1,
          text,
          isCorrect: index === question.correctIndex,
        }))
      : [],
  );
  if (options.length) await tx.questionOption.createMany({ data: options });
  await tx.expertiseQuestion.createMany({
    data: questions.map((question) => ({
      expertiseVersionId: id,
      questionId: question.questionId,
      position: question.position,
      category: question.category,
      topic: question.topic,
      marks: question.marks,
      estimatedMinutes: question.estimatedMinutes,
      rubric: question.type === 'SHORT' ? question.rubric : undefined,
    })),
  });
  const saved = await tx.expertiseVersion.findFirst({
    where: ready,
    select: { _count: { select: { allocatedQuestions: true } } },
  });
  if (!saved?._count.allocatedQuestions) throw new AiTaskRejection('target_not_ready', NOT_READY_MESSAGE, true);
  return { questionCount: saved._count.allocatedQuestions };
}
