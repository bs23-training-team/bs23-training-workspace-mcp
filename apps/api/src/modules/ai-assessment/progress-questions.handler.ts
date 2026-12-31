import { Injectable, OnModuleInit } from '@nestjs/common';
import type { AiAssessmentSetup, AiAssessmentType } from '@bs23/contracts';
import type { Prisma } from '../../generated/prisma/client.js';
import { AiTaskHandlerRegistry } from '../ai-tasks/ai-task-handler.registry.js';
import { AiTaskRejection, type AiTaskHandler, type AiTaskRecord, type AiTaskTx } from '../ai-tasks/ai-task.types.js';
import { labelByTarget } from '../ai-tasks/pm-labels.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  ALL_QUESTION_TYPES,
  PROGRESS_QUESTIONS_OUTPUT_FORMAT,
  progressQuestionsInstructions,
  type QuestionType,
} from './progress-questions-instructions.js';
import { QuestionsResultError, validateQuestionsResult } from './progress-questions-result.js';

const NOT_READY = 'The question draft is not ready for questions (missing, already written, used, or the user is archived).';

/**
 * AI task handler for PROGRESS_QUESTIONS (F6): a Claude agent writes the questions of a Progress Check draft through MCP.
 * `task.targetId` is the AiQuestionDraft id. Every query is scoped by `task.workspaceId`.
 */
@Injectable()
export class ProgressQuestionsTaskHandler implements AiTaskHandler, OnModuleInit {
  readonly kind = 'PROGRESS_QUESTIONS' as const;

  constructor(
    private readonly registry: AiTaskHandlerRegistry,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  summary(): string {
    return 'Progress Check questions';
  }

  /** For the PM page and PM notices only. */
  async pmLabel(task: AiTaskRecord, tx: AiTaskTx): Promise<string> {
    return (await this.pmLabels([task], tx)).get(task.id) ?? this.summary();
  }

  /** The same labels for many tasks with one query (the PM list). */
  async pmLabels(tasks: AiTaskRecord[], tx: AiTaskTx): Promise<Map<string, string>> {
    return labelByTarget(
      tasks,
      (ids, workspaceIds) =>
        tx.aiQuestionDraft.findMany({ where: { id: { in: ids }, workspaceId: { in: workspaceIds } }, select: { id: true, workspaceId: true, user: { select: { name: true } } } }),
      (row) => `${this.summary()} for ${row.user.name}`,
      this.summary(),
    );
  }

  private async writing(tx: AiTaskTx, task: AiTaskRecord) {
    const draft = await tx.aiQuestionDraft.findFirst({
      where: { id: task.targetId, workspaceId: task.workspaceId },
      include: { user: { select: { name: true, archivedAt: true } } },
    });
    if (!draft || draft.status !== 'WRITING' || draft.user.archivedAt !== null) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    const setup = draft.setup as unknown as AiAssessmentSetup;
    const types = draft.types as unknown as AiAssessmentType[];
    const auto = types.includes('AUTO');
    const allowedTypes: QuestionType[] = auto ? [...ALL_QUESTION_TYPES] : types.filter((t): t is QuestionType => t !== 'AUTO');
    return { draft, setup, auto, allowedTypes };
  }

  /**
   * Rules, count, depth, allowed types, topics, experience and the PM's instruction. No name, email, user id, employee ID, PM name or
   * any id. Topics and experience come from the trainee's own work and are passed on as data.
   */
  async getContext(task: AiTaskRecord, tx: AiTaskTx) {
    const { draft, setup, auto, allowedTypes } = await this.writing(tx, task);
    return {
      instructions: progressQuestionsInstructions(setup.depth, allowedTypes, auto),
      count: draft.count,
      depth: setup.depth,
      allowedTypes,
      topics: setup.topics,
      totalExperience: setup.candidate.totalExperience,
      experienceOnTopics: setup.topicExperience,
      pmInstruction: draft.instruction ?? '',
      outputFormat: PROGRESS_QUESTIONS_OUTPUT_FORMAT,
    };
  }

  /** Validates strictly, stores the questions with a conditional update (still WRITING) and tells the PM who asked. */
  async save(task: AiTaskRecord, result: unknown, tx: AiTaskTx) {
    const { draft, setup, allowedTypes } = await this.writing(tx, task);
    let checked: ReturnType<typeof validateQuestionsResult>;
    try {
      checked = validateQuestionsResult(result, { count: draft.count, allowedTypes, topics: setup.topics });
    } catch (error) {
      if (error instanceof QuestionsResultError) throw new AiTaskRejection('validation_failed', error.message);
      throw error;
    }
    const { count } = await tx.aiQuestionDraft.updateMany({
      where: { id: draft.id, workspaceId: draft.workspaceId, status: 'WRITING' },
      data: { status: 'READY', questions: checked.questions as unknown as Prisma.InputJsonValue, durationMin: checked.durationMin },
    });
    if (count === 0) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    await this.notifications.notifyPm(tx, {
      workspaceId: draft.workspaceId,
      pmId: draft.requestedByPmId,
      category: 'Progress Check submitted',
      title: 'Progress Check questions ready',
      message: `The Progress Check questions for ${draft.user.name} are ready to review.`,
      link: '/pm/final-assessment',
    });
    return { questionCount: checked.questions.length, durationMin: checked.durationMin };
  }
}
