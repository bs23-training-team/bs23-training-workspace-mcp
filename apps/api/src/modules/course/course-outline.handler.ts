import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';
import { AiTaskHandlerRegistry } from '../ai-tasks/ai-task-handler.registry.js';
import { AiTaskService } from '../ai-tasks/ai-task.service.js';
import { labelByTarget } from '../ai-tasks/pm-labels.js';
import { AiTaskRejection, type AiTaskActor, type AiTaskHandler, type AiTaskRecord, type AiTaskTx } from '../ai-tasks/ai-task.types.js';
import { discardDraftOnCancel, requeueOutline } from './course-draft-cancel.js';
import { OUTLINE_OUTPUT_FORMAT, OutlineError, outlineInstructions, validateOutline } from './course-outline.js';

const NOT_READY = 'The course draft is not waiting for an outline (missing or already outlined).';

/**
 * AI task handler for COURSE_OUTLINE (F8): a Claude agent writes the outline of a course through MCP.
 * `task.targetId` is the AiCourseDraft id. Every query is scoped by `task.workspaceId`.
 */
@Injectable()
export class CourseOutlineTaskHandler implements AiTaskHandler, OnModuleInit {
  readonly kind = 'COURSE_OUTLINE' as const;

  constructor(
    private readonly registry: AiTaskHandlerRegistry,
    private readonly aiTasks: AiTaskService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  summary(): string {
    return 'Course outline';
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
        tx.aiCourseDraft.findMany({ where: { id: { in: ids }, workspaceId: { in: workspaceIds } }, select: { id: true, workspaceId: true, title: true } }),
      (row) => `${this.summary()}: ${row.title}`,
      this.summary(),
    );
  }

  /** Cancelling the outline of a draft that is being written deletes the draft (see course-draft-cancel.ts). */
  onCancel(task: AiTaskRecord, tx: AiTaskTx) {
    return discardDraftOnCancel(tx, task);
  }

  /** Retry of a cancelled outline whose draft was discarded starts the course again as a new draft. */
  beforeRequeue(task: AiTaskRecord, tx: AiTaskTx, actor: AiTaskActor) {
    return requeueOutline(tx, task, actor, this.aiTasks);
  }

  private async outlining(tx: AiTaskTx, task: AiTaskRecord) {
    const draft = await tx.aiCourseDraft.findFirst({ where: { id: task.targetId, workspaceId: task.workspaceId } });
    if (!draft || draft.status !== 'OUTLINING') throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    return draft;
  }

  /** The rules, the title the PM typed (as data) and how many modules and lessons to write. No PM name or id. */
  async getContext(task: AiTaskRecord, tx: AiTaskTx) {
    const draft = await this.outlining(tx, task);
    return {
      instructions: outlineInstructions(),
      title: draft.title,
      moduleCount: draft.moduleCount,
      lessonsPerModule: draft.lessonsPerModule,
      outputFormat: OUTLINE_OUTPUT_FORMAT,
    };
  }

  /** Validates strictly, stores the outline, creates the lesson rows and one COURSE_LESSON task per lesson, in course order. */
  async save(task: AiTaskRecord, result: unknown, tx: AiTaskTx) {
    const draft = await this.outlining(tx, task);
    let outline: ReturnType<typeof validateOutline>;
    try {
      outline = validateOutline(result, draft.moduleCount, draft.lessonsPerModule);
    } catch (error) {
      if (error instanceof OutlineError) throw new AiTaskRejection('validation_failed', error.message);
      throw error;
    }

    const { count } = await tx.aiCourseDraft.updateMany({
      where: { id: draft.id, workspaceId: draft.workspaceId, status: 'OUTLINING' },
      data: { status: 'WRITING', outline: outline as unknown as Prisma.InputJsonValue },
    });
    if (count === 0) throw new AiTaskRejection('target_not_ready', NOT_READY, true);

    const rows = outline.modules.flatMap((mod, moduleIndex) =>
      mod.lessons.map((title, lessonIndex) => ({
        id: randomUUID(),
        draftId: draft.id,
        workspaceId: draft.workspaceId,
        moduleIndex,
        lessonIndex,
        title,
      })),
    );
    await tx.aiCourseLessonDraft.createMany({ data: rows });
    for (const row of rows) await this.aiTasks.enqueue(draft.workspaceId, 'COURSE_LESSON', row.id, tx);

    return { modules: outline.modules.length, lessons: rows.length };
  }
}
