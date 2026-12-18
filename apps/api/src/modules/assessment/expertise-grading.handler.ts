import { Injectable, OnModuleInit } from '@nestjs/common';
import { AiTaskHandlerRegistry } from '../ai-tasks/ai-task-handler.registry.js';
import { AiTaskRejection, type AiTaskHandler, type AiTaskRecord, type AiTaskTx } from '../ai-tasks/ai-task.types.js';
import { labelByTarget } from '../ai-tasks/pm-labels.js';
import { applyGrading, loadGrading, type Grade, type LoadedGrading } from './expertise-grading-core.js';
import { gradingRubric, validateWrittenGrades, type WrittenAnswer } from './expertise-grading-output.js';
import { GRADING_INSTRUCTIONS, GRADING_OUTPUT_FORMAT } from './expertise-result-instructions.js';
import { ExpertiseResultsPipeline } from './expertise-results-pipeline.js';
import { ExpertiseSkillResultsService } from './expertise-skill-results.service.js';

const NOT_READY = 'The Skill Assessment is not ready for grading (missing, not handed in, or already graded).';

/**
 * AI task handler for ASSESSMENT_GRADING (F3): a Claude agent marks the written answers of a handed-in Skill Assessment through MCP.
 * `task.targetId` is the ExpertiseVersion id. Every query is scoped by `task.workspaceId`.
 */
@Injectable()
export class AssessmentGradingTaskHandler implements AiTaskHandler, OnModuleInit {
  readonly kind = 'ASSESSMENT_GRADING' as const;

  constructor(
    private readonly registry: AiTaskHandlerRegistry,
    private readonly skillResults: ExpertiseSkillResultsService,
    private readonly pipeline: ExpertiseResultsPipeline,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  summary(): string {
    return 'Skill Assessment grading';
  }

  /** For the PM page and PM notices only. The trainee's name never goes to summary(), getContext() or an MCP tool. */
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

  /** The non-skipped written answers with their saved rubrics. Only the position identifies a question: no name, email or id. */
  async getContext(task: AiTaskRecord, tx: AiTaskTx) {
    const { written } = await this.ready(task, tx);
    return {
      instructions: [...GRADING_INSTRUCTIONS],
      questions: written.map(({ position, question, answer, rubric }) => ({ position, question, answer, rubric })),
      outputFormat: GRADING_OUTPUT_FORMAT,
    };
  }

  /**
   * Validates strictly (every position and criterion exactly once), then marks everything on the server in this transaction:
   * MCQ marks, skipped = 0, totals, skill results, the rule analysis and the next task. A rejection message never carries answer text.
   */
  async save(task: AiTaskRecord, result: unknown, tx: AiTaskTx) {
    const { loaded, written } = await this.ready(task, tx);
    let grades: ReturnType<typeof validateWrittenGrades>;
    try {
      grades = validateWrittenGrades(result, written);
    } catch (error) {
      throw new AiTaskRejection('validation_failed', error instanceof Error ? error.message : 'The grades are not valid.');
    }
    const all = new Map<string, Grade>(loaded.plan.grades);
    for (const { position, questionId } of loaded.plan.written) {
      const grade = grades.get(position)!;
      all.set(questionId, { ...grade, correct: null });
    }
    const results = await applyGrading(tx, this.skillResults, task.targetId, task.workspaceId, all);
    if (!results) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    const nextTasks = await this.pipeline.afterGrading(tx, task.targetId, task.workspaceId, results);
    return { marksObtained: results.marksObtained, totalMarks: results.totalMarks, ...(nextTasks.length ? { nextTasks } : {}) };
  }

  private async ready(task: AiTaskRecord, tx: AiTaskTx): Promise<{ loaded: LoadedGrading; written: WrittenAnswer[] }> {
    const loaded = await loadGrading(tx, task.workspaceId, task.targetId);
    if (!loaded || loaded.status !== 'SUBMITTED' || loaded.marksObtained !== null) {
      throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    }
    try {
      const written = loaded.plan.written.map(({ position, question, answer, rubric, marks }) => ({
        position,
        question,
        answer,
        rubric: gradingRubric(rubric, marks),
      }));
      return { loaded, written };
    } catch {
      throw new AiTaskRejection('target_not_ready', 'A saved written rubric is invalid.', true);
    }
  }
}
