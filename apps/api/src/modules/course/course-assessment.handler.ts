import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { AiTaskHandlerRegistry } from '../ai-tasks/ai-task-handler.registry.js';
import { AiTaskRejection, type AiTaskHandler, type AiTaskRecord, type AiTaskTx } from '../ai-tasks/ai-task.types.js';
import { labelByTarget } from '../ai-tasks/pm-labels.js';
import {
  COURSE_ASSESSMENT_COUNTS,
  COURSE_ASSESSMENT_OUTPUT_FORMAT,
  COURSE_ASSESSMENT_RULES,
  COURSE_ASSESSMENT_TOTAL,
  CourseAssessmentError,
  summaryBullets,
  validateCourseAssessment,
} from './course-assessment.js';
import { AiCourseService } from './ai-course.service.js';
import { CourseAssessmentService } from './course-assessment.service.js';
import { SupabaseStorageService } from './supabase-storage.service.js';

const NOT_READY = 'The course is not waiting for a final assessment (missing, or the questions are already written).';

/**
 * AI task handler for COURSE_ASSESSMENT: a Claude agent writes the one final assessment of a course through MCP.
 * `task.targetId` is the Course id. Every query is scoped by `task.workspaceId`.
 */
@Injectable()
export class CourseAssessmentTaskHandler implements AiTaskHandler, OnModuleInit {
  readonly kind = 'COURSE_ASSESSMENT' as const;
  private readonly logger = new Logger(CourseAssessmentTaskHandler.name);

  constructor(
    private readonly registry: AiTaskHandlerRegistry,
    private readonly storage: SupabaseStorageService,
    private readonly assessments: CourseAssessmentService,
    private readonly courses: AiCourseService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  summary(): string {
    return 'Course final assessment';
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
        tx.course.findMany({ where: { id: { in: ids }, workspaceId: { in: workspaceIds } }, select: { id: true, workspaceId: true, title: true } }),
      (row) => `Final assessment of ${row.title}`,
      this.summary(),
    );
  }

  private async waiting(tx: AiTaskTx, task: AiTaskRecord) {
    const course = await tx.course.findFirst({
      where: { id: task.targetId, workspaceId: task.workspaceId },
      select: {
        id: true,
        workspaceId: true,
        title: true,
        finalAssessment: true,
        modules: {
          orderBy: { order: 'asc' },
          select: { title: true, lessons: { orderBy: { order: 'asc' }, select: { title: true, filePath: true } } },
        },
      },
    });
    if (!course || course.finalAssessment !== null || course.modules.length === 0) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    return course;
  }

  /**
   * The rules, the question counts, the course title, and the modules in order with their lesson titles and summary points.
   * No learner, PM, user id or any other id: the course is described by its text only, and that text is data.
   */
  async getContext(task: AiTaskRecord, tx: AiTaskTx) {
    const course = await this.waiting(tx, task);
    const modules = [];
    for (const module of course.modules) {
      const lessons = [];
      for (const lesson of module.lessons) {
        const markdown = await this.storage.downloadLessonMarkdown(lesson.filePath).catch(() => null);
        // A lesson that cannot be read is said so, not shown as a lesson with nothing in it.
        lessons.push(markdown === null ? { title: lesson.title, summary: [], summaryUnavailable: true } : { title: lesson.title, summary: summaryBullets(markdown) });
      }
      modules.push({ title: module.title, lessons });
    }
    return {
      instructions: COURSE_ASSESSMENT_RULES,
      courseTitle: course.title,
      questionCounts: { ...COURSE_ASSESSMENT_COUNTS, total: COURSE_ASSESSMENT_TOTAL },
      modules,
      outputFormat: COURSE_ASSESSMENT_OUTPUT_FORMAT,
    };
  }

  /**
   * Validates strictly and stores the set on the course with a conditional update (only while it is still empty): a clash is a fatal
   * rejection. The duration is the minutes of the questions added up, 5 to 240.
   */
  async save(task: AiTaskRecord, result: unknown, tx: AiTaskTx) {
    const course = await this.waiting(tx, task);
    let checked: ReturnType<typeof validateCourseAssessment>;
    try {
      checked = validateCourseAssessment(result, course.modules.map((m) => m.title));
    } catch (error) {
      if (error instanceof CourseAssessmentError) throw new AiTaskRejection('validation_failed', error.message);
      throw error;
    }
    const { count } = await tx.course.updateMany({
      where: { id: course.id, workspaceId: course.workspaceId, finalAssessment: { equals: Prisma.DbNull } },
      data: {
        finalAssessment: checked.questions as unknown as Prisma.InputJsonValue,
        finalAssessmentDurationMin: checked.durationMin,
      },
    });
    if (count === 0) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    // An AI course waits for this set: it becomes ready to review, and the PM is told, in the same transaction.
    await this.courses.finishDraft(tx, course.workspaceId, course.id);
    return { questionCount: checked.questions.length, durationMin: checked.durationMin };
  }

  /** Gives the final assessment to every learner who already finished the course. Logged, never thrown: the save succeeded. */
  async afterCommit(task: AiTaskRecord): Promise<void> {
    const created = await this.assessments.createForWaitingLearners(task.workspaceId, task.targetId);
    this.logger.log(`Final assessment of a course: ${created} learner(s) were waiting.`);
  }
}
