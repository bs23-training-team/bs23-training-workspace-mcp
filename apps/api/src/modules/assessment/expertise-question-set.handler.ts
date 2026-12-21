import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { AiTaskHandlerRegistry } from '../ai-tasks/ai-task-handler.registry.js';
import {
  AiTaskRejection,
  type AiTaskCancelEffect,
  type AiTaskHandler,
  type AiTaskRecord,
  type AiTaskRequestOptions,
  type AiTaskStaged,
  type AiTaskTx,
} from '../ai-tasks/ai-task.types.js';
import { labelByTarget } from '../ai-tasks/pm-labels.js';
import { normalizedQuestionText, validateExpertiseQuestions } from './expertise-question-output.js';
import { BATCH_SIZE, batchCount, batchSlice } from './expertise-question-batches.js';
import { candidateContextFor } from './expertise-intake-topics.js';
import { parseIntake } from './intake-input.js';
import type { PlannedQuestion } from './expertise-question-plan.js';
import { QUESTION_SET_INSTRUCTIONS, QUESTION_SET_OUTPUT_FORMAT } from './expertise-question-instructions.js';
import { NOT_READY_MESSAGE, loadReadyAssessment, persistExpertiseQuestionSet, planFor } from './expertise-question-set.js';

/**
 * AI task handler for QUESTION_SET: the Skill Assessment question set that a Claude agent writes through MCP.
 * `task.targetId` is the ExpertiseVersion id. Every query is scoped by `task.workspaceId`.
 */
@Injectable()
export class QuestionSetTaskHandler implements AiTaskHandler, OnModuleInit {
  readonly kind = 'QUESTION_SET' as const;

  constructor(private readonly registry: AiTaskHandlerRegistry) {}

  onModuleInit() {
    this.registry.register(this);
  }

  /** No name, email, user id, employee ID or intake text. */
  summary(): string {
    return 'Skill Assessment question set';
  }

  /** For the PM page and the failure notice only. The trainee's name never goes to summary(), getContext() or an MCP tool. */
  async pmLabel(task: AiTaskRecord, tx: AiTaskTx): Promise<string> {
    return (await this.pmLabels([task], tx)).get(task.id) ?? this.summary();
  }

  /** The same labels for many tasks with one query (the PM list). */
  async pmLabels(tasks: AiTaskRecord[], tx: AiTaskTx): Promise<Map<string, string>> {
    return labelByTarget(
      tasks,
      (ids, workspaceIds) =>
        tx.expertiseVersion.findMany({ where: { id: { in: ids }, workspaceId: { in: workspaceIds } }, select: { id: true, workspaceId: true, user: { select: { name: true } } } }),
      (row) => `${this.summary()} for ${row.user.name}`,
      this.summary(),
    );
  }

  /**
   * The rules, this batch's slice of the plan and the answer format. The plan holds topics, categories, levels, kinds, marks and minutes.
   * candidateContext adds cleaned names from the intake (skills, interests, roles, project skills) as untrusted data; it never goes into the instructions.
   * `batch` is 1-based and defaults to 1; a set of 10 questions or fewer is batch 1 of 1.
   */
  async getContext(task: AiTaskRecord, tx: AiTaskTx, options?: AiTaskRequestOptions) {
    const assessment = await loadReadyAssessment(tx, task.workspaceId, task.targetId);
    if (!assessment) throw new AiTaskRejection('target_not_ready', NOT_READY_MESSAGE, true);
    const plan = planFor(assessment);
    const totalBatches = batchCount(plan);
    const batch = options?.batch ?? 1;
    this.checkBatch(batch, totalBatches);
    return {
      instructions: [...QUESTION_SET_INSTRUCTIONS],
      batch,
      totalBatches,
      batchSize: BATCH_SIZE,
      plan: batchSlice(plan, batch),
      candidateContext: candidateContextFor(parseIntake(assessment.intake, 'stored')),
      outputFormat: QUESTION_SET_OUTPUT_FORMAT,
    };
  }

  private checkBatch(batch: number, totalBatches: number) {
    if (!Number.isInteger(batch) || batch < 1 || batch > totalBatches) {
      throw new AiTaskRejection('invalid_batch', `The batch must be a whole number from 1 to ${totalBatches}.`);
    }
  }

  /**
   * Validates one batch alone and against the texts of the other staged batches, then keeps it in AiQuestionBatch (a re-sent batch replaces
   * the old one). Nothing reaches Question, QuestionOption or ExpertiseQuestion. Returns nothing when every batch is staged: `save` then writes the set.
   * The rejection message names a position and a rule, never question, option or rubric text.
   */
  async stage(task: AiTaskRecord, result: unknown, tx: AiTaskTx, options?: AiTaskRequestOptions): Promise<AiTaskStaged | undefined> {
    const assessment = await loadReadyAssessment(tx, task.workspaceId, task.targetId);
    if (!assessment) throw new AiTaskRejection('target_not_ready', NOT_READY_MESSAGE, true);
    const plan = planFor(assessment);
    const totalBatches = batchCount(plan);
    if (options?.batch === undefined && totalBatches > 1) {
      throw new AiTaskRejection('batch_required', `This set has ${totalBatches} batches. Send the batch number with the questions of that batch.`);
    }
    const batch = options?.batch ?? 1;
    this.checkBatch(batch, totalBatches);

    // Two batches saved at the same moment must see each other, or neither would notice that the set is complete.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-question-batch:${task.id}`}))`;
    const staged = await tx.aiQuestionBatch.findMany({
      where: { workspaceId: task.workspaceId, taskId: task.id },
      select: { batch: true, questions: true },
    });
    const otherTexts = staged.filter((row) => row.batch !== batch).flatMap((row) => textsOf(row.questions));
    let generated: ReturnType<typeof validateExpertiseQuestions>;
    try {
      generated = validateExpertiseQuestions(result, batchSlice(plan, batch), otherTexts);
    } catch (error) {
      throw new AiTaskRejection('validation_failed', `Batch ${batch}: ${error instanceof Error ? error.message : 'The questions are not valid.'}`);
    }
    await tx.aiQuestionBatch.upsert({
      where: { taskId_batch: { taskId: task.id, batch } },
      create: { workspaceId: task.workspaceId, taskId: task.id, batch, questions: generated as unknown as Prisma.InputJsonValue },
      update: { questions: generated as unknown as Prisma.InputJsonValue },
    });

    const present = new Set(staged.map((row) => row.batch));
    present.add(batch);
    if (present.size >= totalBatches) return undefined;
    const missing = Array.from({ length: totalBatches }, (_, index) => index + 1).filter((number) => !present.has(number));
    return { output: { batch, totalBatches, stagedBatches: present.size, complete: false, missingBatches: missing } };
  }

  /**
   * Runs once every batch is staged (or at once for a set of 10 questions or fewer). Rebuilds the plan on the server, checks the whole set once
   * (count, marks, minutes, no repeated question) and writes it in the caller's transaction, then deletes the staged batches.
   */
  async save(task: AiTaskRecord, _result: unknown, tx: AiTaskTx, _options?: AiTaskRequestOptions) {
    const assessment = await loadReadyAssessment(tx, task.workspaceId, task.targetId);
    if (!assessment) throw new AiTaskRejection('target_not_ready', NOT_READY_MESSAGE, true);
    const plan = planFor(assessment);
    const rows = await tx.aiQuestionBatch.findMany({
      where: { workspaceId: task.workspaceId, taskId: task.id },
      orderBy: { batch: 'asc' },
      select: { batch: true, questions: true },
    });
    if (rows.length !== batchCount(plan) || rows.some((row, index) => row.batch !== index + 1)) {
      throw new AiTaskRejection('batches_missing', 'Some batches of the question set are missing. Send every batch first.');
    }
    const questions = rows.flatMap((row) => (Array.isArray(row.questions) ? row.questions : []));
    let generated: ReturnType<typeof validateExpertiseQuestions>;
    try {
      generated = validateExpertiseQuestions({ questions }, plan);
      checkWholeSet(generated, assessment.totalMarks, assessment.durationMin);
    } catch (error) {
      throw new AiTaskRejection('validation_failed', error instanceof Error ? error.message : 'The question set is not valid.');
    }
    const saved = await persistExpertiseQuestionSet(tx, assessment, plan, generated);
    await this.dropStaged(task, tx);
    return saved;
  }

  /** The task failed: the staged batches go with it. */
  async onFail(task: AiTaskRecord, tx: AiTaskTx): Promise<void> {
    await this.dropStaged(task, tx);
  }

  /** The task was cancelled: the staged batches go with it. The task itself stays CANCELLED (with Retry). */
  async onCancel(task: AiTaskRecord, tx: AiTaskTx): Promise<AiTaskCancelEffect | void> {
    await this.dropStaged(task, tx);
  }

  private async dropStaged(task: AiTaskRecord, tx: AiTaskTx) {
    await tx.aiQuestionBatch.deleteMany({ where: { workspaceId: task.workspaceId, taskId: task.id } });
  }
}

function textsOf(questions: unknown): string[] {
  if (!Array.isArray(questions)) return [];
  return questions.flatMap((question) => {
    const text = (question as { text?: unknown } | null)?.text;
    return typeof text === 'string' ? [normalizedQuestionText(text)] : [];
  });
}

/** The marks add up to the total exactly and the estimated minutes fit in the time. Messages carry numbers only. */
function checkWholeSet(questions: ReadonlyArray<Pick<PlannedQuestion, 'marks' | 'estimatedMinutes'>>, totalMarks: number, durationMin: number) {
  const marks = questions.reduce((sum, question) => sum + question.marks, 0);
  if (marks !== totalMarks) throw new Error('The marks of the whole set do not add up to the total marks.');
  const minutes = questions.reduce((sum, question) => sum + question.estimatedMinutes, 0);
  if (minutes > durationMin) throw new Error('The estimated minutes of the whole set are more than the time allowed.');
}
