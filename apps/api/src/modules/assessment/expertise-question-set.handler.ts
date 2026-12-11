import { Injectable, OnModuleInit } from '@nestjs/common';
import { AiTaskHandlerRegistry } from '../ai-tasks/ai-task-handler.registry.js';
import { AiTaskRejection, type AiTaskHandler, type AiTaskRecord, type AiTaskTx } from '../ai-tasks/ai-task.types.js';
import { validateExpertiseQuestions } from './expertise-question-output.js';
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
    const version = await tx.expertiseVersion.findFirst({
      where: { id: task.targetId, workspaceId: task.workspaceId },
      select: { user: { select: { name: true } } },
    });
    return version ? `${this.summary()} for ${version.user.name}` : this.summary();
  }

  /** The rules, the plan and the answer format. The plan holds topics, categories, levels, marks and minutes only. */
  async getContext(task: AiTaskRecord, tx: AiTaskTx) {
    const assessment = await loadReadyAssessment(tx, task.workspaceId, task.targetId);
    if (!assessment) throw new AiTaskRejection('target_not_ready', NOT_READY_MESSAGE, true);
    return {
      instructions: [...QUESTION_SET_INSTRUCTIONS],
      plan: planFor(assessment),
      outputFormat: QUESTION_SET_OUTPUT_FORMAT,
    };
  }

  /**
   * Rebuilds the plan on the server (the agent's own plan is never trusted), validates the result with
   * validateExpertiseQuestions, and writes the set in the caller's transaction.
   * The rejection message names a position and a rule, never question, option or rubric text.
   */
  async save(task: AiTaskRecord, result: unknown, tx: AiTaskTx) {
    const assessment = await loadReadyAssessment(tx, task.workspaceId, task.targetId);
    if (!assessment) throw new AiTaskRejection('target_not_ready', NOT_READY_MESSAGE, true);
    const plan = planFor(assessment);
    let generated: ReturnType<typeof validateExpertiseQuestions>;
    try {
      generated = validateExpertiseQuestions(result, plan);
    } catch (error) {
      throw new AiTaskRejection('validation_failed', error instanceof Error ? error.message : 'The question set is not valid.');
    }
    return persistExpertiseQuestionSet(tx, assessment, plan, generated);
  }
}
