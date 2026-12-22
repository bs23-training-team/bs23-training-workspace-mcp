import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AiAssessmentSetup, CourseFinalAssessmentView, PmCourseFinalAssessment } from '@bs23/contracts';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AiTaskService } from '../ai-tasks/ai-task.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { COURSE_ASSESSMENT_TYPES } from './course-assessment.js';

type Tx = Prisma.TransactionClient;

/** What `ensureForLearner` found. Only CREATED and PREPARING changed anything. */
export type EnsureResult = 'CREATED' | 'EXISTS' | 'PREPARING' | 'NOT_COMPLETE' | 'NOT_ASSIGNED';

const day = (d: Date) => new Date(`${d.toISOString().slice(0, 10)}T00:00:00.000Z`);

/**
 * The final assessment of a course: the ONE place that decides whether a learner has one and creates it.
 *
 * Every path goes through `ensureForLearner`: the last lesson completed, the roadmap or course page read by the learner, and the
 * course's question set being saved. The rule: the learner is assigned the course, has completed every lesson of it and has no
 * final assessment for it yet. Then, with a question set on the course, a FinalAssessment (period COURSE) is created; without
 * one, a COURSE_ASSESSMENT task is queued and nothing is created.
 */
@Injectable()
export class CourseAssessmentService {
  private readonly logger = new Logger(CourseAssessmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly aiTasks: AiTaskService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Asks an agent for the question set of the course (idempotent). A task that failed or was cancelled is the PM's to retry. */
  async requestQuestions(tx: Tx, workspaceId: string, courseId: string, pmId?: string): Promise<void> {
    const stuck = await tx.aiTask.findFirst({
      where: { workspaceId, kind: 'COURSE_ASSESSMENT', targetId: courseId, status: { in: ['FAILED', 'CANCELLED'] } },
      select: { id: true },
    });
    if (!stuck) await this.aiTasks.enqueue(workspaceId, 'COURSE_ASSESSMENT', courseId, tx, pmId);
  }

  /**
   * A course a PM made by hand: if it has a lesson and no question set, an agent is asked to write it now (idempotent). The learner
   * paths stay as a safety net when this does not run.
   */
  async requestForNewCourse(workspaceId: string, courseId: string, pmId?: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const course = await tx.course.findFirst({ where: { id: courseId, workspaceId }, select: { finalAssessmentDurationMin: true } });
      if (!course || course.finalAssessmentDurationMin !== null) return;
      if ((await tx.lessonContent.count({ where: { workspaceId, module: { courseId } } })) === 0) return;
      await this.requestQuestions(tx, workspaceId, courseId, pmId);
    });
  }

  /**
   * For the PM's course page: WRITING while a task is open, READY once the set is saved (only the counts, never a question or an
   * answer), FAILED when the last task failed or was cancelled (the PM retries it on the AI tasks page), NONE before any task
   * or when the last task is DONE but the course has no set (nothing is waiting and nothing failed).
   */
  async stateForPm(workspaceId: string, courseId: string): Promise<PmCourseFinalAssessment | null> {
    const course = await this.prisma.course.findFirst({
      where: { id: courseId, workspaceId },
      select: { finalAssessment: true, finalAssessmentDurationMin: true },
    });
    if (!course) return null;
    if (course.finalAssessment !== null) {
      const questions = course.finalAssessment as Prisma.JsonArray;
      return { state: 'READY', questionCount: questions.length, durationMin: course.finalAssessmentDurationMin };
    }
    const latest = await this.prisma.aiTask.findMany({
      where: { workspaceId, kind: 'COURSE_ASSESSMENT', targetId: courseId },
      orderBy: { createdAt: 'desc' },
      select: { status: true },
    });
    const state = latest.some((t) => t.status === 'QUEUED' || t.status === 'CLAIMED') ? 'WRITING' : latest[0] && latest[0].status !== 'DONE' ? 'FAILED' : 'NONE';
    return { state, questionCount: null, durationMin: null };
  }

  /** Whether the course has lessons and the learner has completed every one of them. */
  async allLessonsComplete(db: Tx | PrismaService, workspaceId: string, userId: string, courseId: string): Promise<boolean> {
    const where = { workspaceId, module: { courseId } };
    const total = await db.lessonContent.count({ where });
    if (total === 0) return false;
    const done = await db.lessonProgress.count({ where: { workspaceId, userId, lesson: where } });
    return done >= total;
  }

  /**
   * `allLessonsComplete` for many courses at once, with ONE query whatever the number of courses. Same rule, counted the same way:
   * a course is complete when the learner's progress rows for its lessons number at least its lessons, and a course with no lessons
   * is not complete (lessons are those of the workspace whose module belongs to the course). Every asked course is in the result.
   */
  async lessonsCompleteFor(
    db: Tx | PrismaService,
    workspaceId: string,
    userId: string,
    courseIds: string[],
  ): Promise<Map<string, boolean>> {
    const complete = new Map<string, boolean>(courseIds.map((id) => [id, false]));
    if (courseIds.length === 0) return complete;
    const rows = await db.$queryRaw<{ courseId: string; total: bigint; done: bigint }[]>`
      SELECT m."courseId",
             COUNT(*) AS total,
             COUNT(lp."id") AS done
      FROM "LessonContent" l
      JOIN "CourseModule" m ON m."id" = l."moduleId"
      LEFT JOIN "LessonProgress" lp
        ON lp."lessonId" = l."id" AND lp."workspaceId" = ${workspaceId} AND lp."userId" = ${userId}
      WHERE l."workspaceId" = ${workspaceId} AND m."courseId" = ANY(${courseIds})
      GROUP BY m."courseId"
    `;
    for (const row of rows) {
      const total = Number(row.total);
      complete.set(row.courseId, total > 0 && Number(row.done) >= total);
    }
    return complete;
  }

  /** Decides and creates, inside the caller's transaction. Safe to call again and from two places at once. */
  async ensureForLearner(tx: Tx, workspaceId: string, userId: string, courseId: string): Promise<EnsureResult> {
    const assignment = await tx.courseAssignment.findFirst({
      where: { workspaceId, userId, courseId },
      select: { assignedById: true, assignedAt: true },
    });
    if (!assignment) return 'NOT_ASSIGNED';
    if (!(await this.allLessonsComplete(tx, workspaceId, userId, courseId))) return 'NOT_COMPLETE';
    if (await tx.finalAssessment.findFirst({ where: { workspaceId, userId, courseId }, select: { id: true } })) return 'EXISTS';

    const course = await tx.course.findFirst({
      where: { id: courseId, workspaceId },
      select: {
        title: true,
        finalAssessment: true,
        finalAssessmentDurationMin: true,
        modules: { select: { title: true }, orderBy: { order: 'asc' } },
      },
    });
    if (!course) return 'NOT_ASSIGNED';
    if (course.finalAssessment === null || course.finalAssessmentDurationMin === null) {
      await this.requestQuestions(tx, workspaceId, courseId);
      return 'PREPARING';
    }
    const user = await tx.user.findFirst({ where: { workspaceId, userId }, select: { name: true, archivedAt: true } });
    if (!user || user.archivedAt !== null) return 'NOT_ASSIGNED';

    const questions = course.finalAssessment as Prisma.JsonArray;
    const setup: AiAssessmentSetup = {
      candidate: { fullName: user.name, employeeId: '', totalExperience: 'Not stated' },
      topics: course.modules.map((m) => m.title),
      depth: 'INTERMEDIATE',
      durationMin: course.finalAssessmentDurationMin,
      topicExperience: `The learner has completed every lesson of the course "${course.title}". There are no sprint tasks: the questions cover the lessons of the course.`,
      types: [...COURSE_ASSESSMENT_TYPES],
    };
    const today = day(new Date());
    const { count } = await tx.finalAssessment.createMany({
      data: [
        {
          id: randomUUID(),
          workspaceId,
          userId,
          courseId,
          createdById: assignment.assignedById,
          period: 'COURSE',
          periodStart: day(assignment.assignedAt) <= today ? day(assignment.assignedAt) : today,
          periodEnd: today,
          assessmentDate: today,
          durationMin: course.finalAssessmentDurationMin,
          setup: setup as unknown as Prisma.InputJsonValue,
          questions: questions as Prisma.InputJsonValue,
        },
      ],
      // The unique index (userId, courseId) decides when two paths get here together: the loser creates nothing and tells nobody.
      skipDuplicates: true,
    });
    if (count === 0) return 'EXISTS';

    await this.notifications.notifyUser(tx, {
      workspaceId,
      userId,
      category: 'Progress Check assigned',
      title: 'Final assessment',
      message: `You finished every lesson of ${course.title}. Your final assessment is ready: ${questions.length} questions, ${course.finalAssessmentDurationMin} minutes. The time starts when you press Start.`,
      link: '/trainee/final-assessment',
    });
    await this.notifications.notifyAllPms(tx, {
      workspaceId,
      category: 'Final assessment',
      title: 'Final assessment ready',
      message: `${user.name} finished every lesson of ${course.title}. The final assessment was given automatically.`,
      link: '/pm/final-assessment',
    });
    return 'CREATED';
  }

  /**
   * After a question set is saved: gives the final assessment to every learner of the course who already finished every lesson.
   * One transaction per learner, so one failure does not hold back the others; errors are logged. Whoever is missed is healed
   * by the next roadmap read.
   */
  async createForWaitingLearners(workspaceId: string, courseId: string): Promise<number> {
    const assignments = await this.prisma.courseAssignment.findMany({ where: { workspaceId, courseId }, select: { userId: true } });
    let created = 0;
    for (const { userId } of assignments) {
      try {
        const result = await this.prisma.$transaction((tx) => this.ensureForLearner(tx, workspaceId, userId, courseId));
        if (result === 'CREATED') created += 1;
      } catch (error) {
        this.logger.error(`Creating the final assessment of a learner failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return created;
  }

  /**
   * What the learner's roadmap shows for each course. A course the learner finished that has no final assessment yet goes through
   * `ensureForLearner` first, so learners who finished before this feature get theirs on their next visit.
   */
  async viewsFor(workspaceId: string, userId: string, courseIds: string[]): Promise<Map<string, CourseFinalAssessmentView>> {
    const views = new Map<string, CourseFinalAssessmentView>();
    if (courseIds.length === 0) return views;
    // One query for all courses (it used to run two counts per course).
    const completion = await this.lessonsCompleteFor(this.prisma, workspaceId, userId, courseIds);
    const courses = courseIds.map((id) => ({ id, complete: completion.get(id) === true }));
    const read = () =>
      this.prisma.finalAssessment.findMany({
        where: { workspaceId, userId, courseId: { in: courses.map((c) => c.id) } },
        select: { id: true, courseId: true, status: true, report: true, reportConfirmedAt: true },
      });
    let rows = await read();
    const missing = courses.filter((c) => c.complete && !rows.some((r) => r.courseId === c.id));
    if (missing.length > 0) {
      for (const course of missing) {
        try {
          await this.prisma.$transaction((tx) => this.ensureForLearner(tx, workspaceId, userId, course.id));
        } catch (error) {
          this.logger.error(`Checking the final assessment of a course failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      rows = await read();
    }
    for (const course of courses) {
      const row = rows.find((r) => r.courseId === course.id);
      if (!course.complete && !row) views.set(course.id, { state: 'LOCKED', assessmentId: null, score: null });
      else if (!row) views.set(course.id, { state: 'PREPARING', assessmentId: null, score: null });
      else {
        // The result exists for the trainee only after a PM confirmed it.
        const score = row.report === null || row.reportConfirmedAt === null ? null : ((row.report as { score?: number }).score ?? null);
        const state = score !== null ? 'REPORTED' : row.status === 'SUBMITTED' ? 'SUBMITTED' : row.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'READY';
        views.set(course.id, { state, assessmentId: row.id, score });
      }
    }
    return views;
  }
}
