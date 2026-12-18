import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { AiTaskHandlerRegistry } from '../ai-tasks/ai-task-handler.registry.js';
import { AiTaskRejection, type AiTaskHandler, type AiTaskRecord, type AiTaskTx } from '../ai-tasks/ai-task.types.js';
import { labelByTarget } from '../ai-tasks/pm-labels.js';
import { AiCourseService } from './ai-course.service.js';
import { discardDraftOnCancel, requeueLesson } from './course-draft-cancel.js';
import { LESSON_OUTPUT_FORMAT, LessonError, lessonInstructions, validateLesson } from './course-lesson.js';
import { lessonFilePath } from './course.service.js';
import { SupabaseStorageService } from './supabase-storage.service.js';

const NOT_READY = 'The lesson is not waiting to be written (missing, already written, or its course is not being written).';

/**
 * AI task handler for COURSE_LESSON (F8): a Claude agent writes one lesson of a course through MCP.
 * `task.targetId` is the AiCourseLessonDraft id. Every query is scoped by `task.workspaceId`.
 * When the last lesson is saved the draft becomes ASSEMBLING; `afterCommit` then builds the course outside the transaction.
 */
@Injectable()
export class CourseLessonTaskHandler implements AiTaskHandler, OnModuleInit {
  readonly kind = 'COURSE_LESSON' as const;

  constructor(
    private readonly registry: AiTaskHandlerRegistry,
    private readonly courses: AiCourseService,
    private readonly storage: SupabaseStorageService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  summary(): string {
    return 'Course lesson';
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
        tx.aiCourseLessonDraft.findMany({ where: { id: { in: ids }, workspaceId: { in: workspaceIds } }, select: { id: true, workspaceId: true, moduleIndex: true, lessonIndex: true, draft: { select: { title: true } } } }),
      (row) => `Lesson ${row.moduleIndex + 1}.${row.lessonIndex + 1} of ${row.draft.title}`,
      this.summary(),
    );
  }

  private async writing(tx: AiTaskTx, task: AiTaskRecord) {
    const lesson = await tx.aiCourseLessonDraft.findFirst({
      where: { id: task.targetId, workspaceId: task.workspaceId },
      include: { draft: true },
    });
    if (!lesson || lesson.status !== 'WRITING' || lesson.draft.status !== 'WRITING') {
      throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    }
    const outline = lesson.draft.outline as unknown as { modules: { title: string }[] } | null;
    const moduleTitle = outline?.modules[lesson.moduleIndex]?.title;
    if (!moduleTitle) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    return { lesson, draft: lesson.draft, moduleTitle };
  }

  /** Cancelling a lesson task of a draft that is being written deletes the draft (see course-draft-cancel.ts). */
  onCancel(task: AiTaskRecord, tx: AiTaskTx) {
    return discardDraftOnCancel(tx, task);
  }

  /** Retry of a cancelled lesson task is refused once its draft was discarded. */
  beforeRequeue(task: AiTaskRecord, tx: AiTaskTx) {
    return requeueLesson(tx, task);
  }

  /** The rules and the three titles (data). No PM name or id, no file path. */
  async getContext(task: AiTaskRecord, tx: AiTaskTx) {
    const { lesson, draft, moduleTitle } = await this.writing(tx, task);
    return {
      instructions: lessonInstructions(),
      courseTitle: draft.title,
      moduleTitle,
      lessonTitle: lesson.title,
      outputFormat: LESSON_OUTPUT_FORMAT,
    };
  }

  /**
   * Validates strictly, drops references that are not https or do not answer, stores the markdown, marks the lesson READY and, for the
   * last lesson, moves the draft to ASSEMBLING.
   */
  async save(task: AiTaskRecord, result: unknown, tx: AiTaskTx) {
    // One lesson of a draft at a time: the last two lessons saved together must not both think another one is still open.
    const first = await tx.aiCourseLessonDraft.findFirst({ where: { id: task.targetId, workspaceId: task.workspaceId }, select: { draftId: true } });
    if (first) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-course-draft-lessons:${first.draftId}`}))`;

    const { lesson, draft } = await this.writing(tx, task);
    let checked: ReturnType<typeof validateLesson>;
    try {
      checked = validateLesson(result);
    } catch (error) {
      if (error instanceof LessonError) throw new AiTaskRejection('validation_failed', error.message);
      throw error;
    }
    const references = await this.courses.keepReachable(checked.references);

    const filePath = lessonFilePath(task.workspaceId, draft.courseId, lesson.id);
    await this.storage.uploadLessonMarkdown(filePath, checked.markdown);

    const { count } = await tx.aiCourseLessonDraft.updateMany({
      where: { id: lesson.id, workspaceId: lesson.workspaceId, status: 'WRITING' },
      data: {
        status: 'READY',
        filePath,
        references: references as unknown as Prisma.InputJsonValue,
        codeExamples: checked.codeExamples as unknown as Prisma.InputJsonValue,
      },
    });
    if (count === 0) throw new AiTaskRejection('target_not_ready', NOT_READY, true);

    const waiting = await tx.aiCourseLessonDraft.count({ where: { draftId: draft.id, workspaceId: draft.workspaceId, status: 'WRITING' } });
    if (waiting === 0) {
      await tx.aiCourseDraft.updateMany({
        where: { id: draft.id, workspaceId: draft.workspaceId, status: 'WRITING' },
        data: { status: 'ASSEMBLING' },
      });
    }
    return { words: checked.markdown.split(/\s+/).filter(Boolean).length, references: references.length, lastLesson: waiting === 0 };
  }

  /** Builds the course when this was the last lesson. Errors are logged by the service and never reach the agent. */
  async afterCommit(task: AiTaskRecord): Promise<void> {
    await this.courses.afterLessonSaved(task);
  }
}
