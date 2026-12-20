import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SupabaseStorageService } from './supabase-storage.service.js';

/** What deleting a course will remove, in numbers a PM can read. */
export interface CourseDeleteImpact {
  assignees: number;
  traineesStarted: number;
  finalAssessmentAttempts: number;
}

/** How many rows each table lost. Returned by the delete, so a test (and a log line) can say exactly what went. */
export interface CourseDeleteCounts {
  aiTasks: number;
  aiTaskEvents: number;
  drafts: number;
  lessonDrafts: number;
  notifications: number;
  finalAssessments: number;
  finalAssessmentEvents: number;
  questionSets: number;
  questions: number;
  attempts: number;
  lessonProgress: number;
  assignments: number;
  modules: number;
  lessons: number;
  recommendationsDeleted: number;
  recommendationsUnlinked: number;
  recommendationsReset: number;
  files: number;
}

/** A draft in one of these states is being built by an agent right now: the course cannot go while it runs. */
const BUSY_DRAFT_STATUSES = ['ASSEMBLING', 'WRITING_ASSESSMENT'] as const;

/**
 * Deletes a whole course with everything that hangs on it. Every foreign key of the schema is Restrict,
 * so each table is emptied by hand, children first, in ONE transaction, and always scoped by the workspace.
 * XP and badges stay (their attemptId is set to null). The lesson files in storage are deleted after the
 * commit; a file that cannot be deleted is logged and never fails the delete.
 */
@Injectable()
export class CourseDeletionService {
  private readonly logger = new Logger(CourseDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: SupabaseStorageService,
  ) {}

  /** The numbers the delete dialog shows. 404 for a course of another workspace. */
  async impact(workspaceId: string, courseId: string): Promise<CourseDeleteImpact> {
    await this.requireCourse(workspaceId, courseId);
    const lessonIds = (
      await this.prisma.lessonContent.findMany({
        where: { workspaceId, module: { courseId } },
        select: { id: true },
      })
    ).map((l) => l.id);
    const [assignees, started, finalAssessmentAttempts] = await Promise.all([
      this.prisma.courseAssignment.count({ where: { workspaceId, courseId } }),
      lessonIds.length === 0
        ? Promise.resolve([])
        : this.prisma.lessonProgress.findMany({
            where: { workspaceId, lessonId: { in: lessonIds } },
            distinct: ['userId'],
            select: { userId: true },
          }),
      this.prisma.finalAssessment.count({ where: { workspaceId, courseId } }),
    ]);
    return { assignees, traineesStarted: started.length, finalAssessmentAttempts };
  }

  async delete(workspaceId: string, courseId: string): Promise<CourseDeleteCounts> {
    await this.requireCourse(workspaceId, courseId);

    const { counts, filePaths } = await this.prisma.$transaction(
      async (tx) => {
        const busy = await tx.aiCourseDraft.count({
          where: { workspaceId, courseId, status: { in: [...BUSY_DRAFT_STATUSES] } },
        });
        if (busy > 0) {
          throw new ConflictException(
            'This course is still being built by your Claude agent. Wait for it to finish, or cancel the task, then delete the course.',
          );
        }
        const course = await tx.course.findFirst({ where: { id: courseId, workspaceId }, select: { id: true } });
        if (!course) throw new NotFoundException('Course not found');
        return await this.deleteInTransaction(tx, workspaceId, courseId);
      },
      { timeout: 60_000, maxWait: 10_000 },
    );

    const failed = await this.storage.deleteLessonFiles(filePaths);
    if (failed.length > 0) {
      this.logger.warn(
        `Course ${courseId} deleted, but ${failed.length} of ${filePaths.length} lesson files could not be deleted from storage: ${failed.join(', ')}`,
      );
    }
    this.logger.log(`Course ${courseId} deleted: ${JSON.stringify(counts)}`);
    return counts;
  }

  private async deleteInTransaction(tx: Prisma.TransactionClient, workspaceId: string, courseId: string) {
    const modules = await tx.courseModule.findMany({ where: { workspaceId, courseId }, select: { id: true } });
    const moduleIds = modules.map((m) => m.id);
    const lessons = await tx.lessonContent.findMany({
      where: { workspaceId, moduleId: { in: moduleIds } },
      select: { id: true, filePath: true },
    });
    const lessonIds = lessons.map((l) => l.id);
    const drafts = await tx.aiCourseDraft.findMany({ where: { workspaceId, courseId }, select: { id: true } });
    const draftIds = drafts.map((d) => d.id);
    const lessonDrafts = await tx.aiCourseLessonDraft.findMany({
      where: { workspaceId, draftId: { in: draftIds } },
      select: { id: true, filePath: true },
    });
    const finalAssessments = await tx.finalAssessment.findMany({
      where: { workspaceId, courseId },
      select: { id: true },
    });
    const finalIds = finalAssessments.map((f) => f.id);
    const questionSets = await tx.questionSet.findMany({ where: { workspaceId, courseId }, select: { id: true } });
    const questionSetIds = questionSets.map((q) => q.id);

    // 1. The AI task history of the course: its tasks and their events.
    const taskTargets = [courseId, ...lessonIds, ...draftIds, ...lessonDrafts.map((l) => l.id), ...finalIds];
    const tasks = await tx.aiTask.findMany({
      where: { workspaceId, targetId: { in: taskTargets } },
      select: { id: true },
    });
    const taskIds = tasks.map((t) => t.id);
    const aiTaskEvents = await tx.aiTaskEvent.deleteMany({ where: { workspaceId, taskId: { in: taskIds } } });
    const aiTasks = await tx.aiTask.deleteMany({ where: { workspaceId, id: { in: taskIds } } });

    // 2. Drafts of the course, with their lesson drafts.
    const lessonDraftsDeleted = await tx.aiCourseLessonDraft.deleteMany({
      where: { workspaceId, draftId: { in: draftIds } },
    });
    const draftsDeleted = await tx.aiCourseDraft.deleteMany({ where: { workspaceId, id: { in: draftIds } } });

    // 3. Notices whose link names the course.
    const links = [`/trainee/roadmap/${courseId}`, `/pm/courses/${courseId}`];
    const notifications = await tx.notification.deleteMany({
      where: {
        workspaceId,
        OR: links.flatMap((l) => [{ link: l }, { link: { startsWith: `${l}/` } }, { link: { startsWith: `${l}?` } }]),
      },
    });

    // 4. Final assessments of the course.
    const finalEvents = await tx.finalAssessmentEvent.deleteMany({
      where: { workspaceId, assessmentId: { in: finalIds } },
    });
    const finalDeleted = await tx.finalAssessment.deleteMany({ where: { workspaceId, id: { in: finalIds } } });

    // 5. The older quiz tables: attempts and questions of the course's question sets.
    const attempts = await tx.attempt.findMany({
      where: { workspaceId, questionSetId: { in: questionSetIds } },
      select: { id: true },
    });
    const attemptIds = attempts.map((a) => a.id);
    // XP, badges and completion rows are kept: only their link to the attempt goes.
    await tx.xpEvent.updateMany({ where: { workspaceId, attemptId: { in: attemptIds } }, data: { attemptId: null } });
    await tx.badgeAward.updateMany({ where: { workspaceId, attemptId: { in: attemptIds } }, data: { attemptId: null } });
    await tx.completionEvent.updateMany({
      where: { workspaceId, attemptId: { in: attemptIds } },
      data: { attemptId: null },
    });
    await tx.integrityEvent.deleteMany({ where: { workspaceId, attemptId: { in: attemptIds } } });
    await tx.appeal.deleteMany({ where: { workspaceId, attemptId: { in: attemptIds } } });
    await tx.response.deleteMany({ where: { workspaceId, attemptId: { in: attemptIds } } });
    const attemptsDeleted = await tx.attempt.deleteMany({ where: { workspaceId, id: { in: attemptIds } } });

    const questions = await tx.question.findMany({
      where: { workspaceId, questionSetId: { in: questionSetIds } },
      select: { id: true },
    });
    const questionIds = questions.map((q) => q.id);
    // A question that the expertise tables still use stays, without a question set; the others go.
    const [usedByQuestions, usedByAnswers] = await Promise.all([
      tx.expertiseQuestion.findMany({ where: { questionId: { in: questionIds } }, select: { questionId: true } }),
      tx.expertiseAnswer.findMany({ where: { questionId: { in: questionIds } }, select: { questionId: true } }),
    ]);
    const kept = new Set([...usedByQuestions, ...usedByAnswers].map((r) => r.questionId));
    const goneIds = questionIds.filter((id) => !kept.has(id));
    await tx.question.updateMany({ where: { workspaceId, id: { in: [...kept] } }, data: { questionSetId: null } });
    await tx.proctoringViolation.updateMany({
      where: { workspaceId, questionId: { in: goneIds } },
      data: { questionId: null },
    });
    await tx.response.deleteMany({ where: { workspaceId, questionId: { in: goneIds } } });
    await tx.questionOption.deleteMany({ where: { workspaceId, questionId: { in: goneIds } } });
    const questionsDeleted = await tx.question.deleteMany({ where: { workspaceId, id: { in: goneIds } } });
    await tx.rubric.deleteMany({ where: { workspaceId, questionSetId: { in: questionSetIds } } });

    // 6. Learning rows of the modules and lessons.
    await tx.completionEvent.deleteMany({
      where: { workspaceId, OR: [{ moduleId: { in: moduleIds } }, { lessonId: { in: lessonIds } }] },
    });
    const questionSetsDeleted = await tx.questionSet.deleteMany({ where: { workspaceId, id: { in: questionSetIds } } });
    const lessonProgress = await tx.lessonProgress.deleteMany({ where: { workspaceId, lessonId: { in: lessonIds } } });
    await tx.learnerTopicState.deleteMany({ where: { workspaceId, moduleId: { in: moduleIds } } });
    await tx.modulePrerequisite.deleteMany({
      where: { workspaceId, OR: [{ moduleId: { in: moduleIds } }, { prerequisiteId: { in: moduleIds } }] },
    });
    const lessonsDeleted = await tx.lessonContent.deleteMany({ where: { workspaceId, id: { in: lessonIds } } });
    const modulesDeleted = await tx.courseModule.deleteMany({ where: { workspaceId, id: { in: moduleIds } } });
    const assignments = await tx.courseAssignment.deleteMany({ where: { workspaceId, courseId } });

    // 7. Recommendations. One that only existed for this course goes; a suggestion (it has a version, a title and a skill)
    //    stays without the course, and an approved one is open for approval again.
    const recommendationsDeleted = await tx.$executeRaw`
      DELETE FROM "Recommendation"
      WHERE "workspaceId" = ${workspaceId} AND "courseId" = ${courseId}
        AND NOT ("expertiseVersionId" IS NOT NULL
                 AND NULLIF(btrim("proposedTitle"), '') IS NOT NULL
                 AND NULLIF(btrim("proposedSkill"), '') IS NOT NULL)`;
    const recommendationsReset = await tx.recommendation.updateMany({
      where: { workspaceId, courseId, status: 'APPROVED' },
      data: { status: 'SUGGESTED', approvedById: null, approvedAt: null },
    });
    const recommendationsUnlinked = await tx.recommendation.updateMany({
      where: { workspaceId, courseId },
      data: { courseId: null },
    });

    await tx.course.deleteMany({ where: { id: courseId, workspaceId } });

    const filePaths = [...lessons.map((l) => l.filePath), ...lessonDrafts.map((l) => l.filePath ?? '')].filter(Boolean);
    const counts: CourseDeleteCounts = {
      aiTasks: aiTasks.count,
      aiTaskEvents: aiTaskEvents.count,
      drafts: draftsDeleted.count,
      lessonDrafts: lessonDraftsDeleted.count,
      notifications: notifications.count,
      finalAssessments: finalDeleted.count,
      finalAssessmentEvents: finalEvents.count,
      questionSets: questionSetsDeleted.count,
      questions: questionsDeleted.count,
      attempts: attemptsDeleted.count,
      lessonProgress: lessonProgress.count,
      assignments: assignments.count,
      modules: modulesDeleted.count,
      lessons: lessonsDeleted.count,
      recommendationsDeleted,
      recommendationsUnlinked: recommendationsUnlinked.count,
      recommendationsReset: recommendationsReset.count,
      files: new Set(filePaths).size,
    };
    return { counts, filePaths };
  }

  private async requireCourse(workspaceId: string, courseId: string) {
    const course = await this.prisma.course.findFirst({ where: { id: courseId, workspaceId }, select: { id: true } });
    if (!course) throw new NotFoundException('Course not found');
    return course;
  }
}
