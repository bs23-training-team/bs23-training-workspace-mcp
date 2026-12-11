import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AiTaskService } from '../ai-tasks/ai-task.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SupabaseStorageService } from './supabase-storage.service.js';
import { YoutubeService } from './youtube.service.js';

const roadmapInclude = {
  modules: {
    orderBy: { order: 'asc' as const },
    include: {
      lessons: {
        orderBy: { order: 'asc' as const },
        select: { id: true, title: true, order: true, createdAt: true },
      },
    },
  },
};

/**
 * The fields of an assignment the API always answers with, whether the assignment was just
 * created or already existed.
 */
const assignmentSelect = {
  id: true,
  userId: true,
  courseId: true,
  dueDate: true,
  assignedAt: true,
} as const;

/**
 * The trusted input of `createCourse`. The client never chooses the ids or
 * the file paths: the server builds both.
 */
export type CreateCourseInput = {
  title: string;
  slug: string;
  description: string;
  targetSkills: string[];
  /** The id of the PM who creates the course. */
  createdById?: string;
  /** The id of the course. The server generates one when it is not given. */
  courseId?: string;
  modules: {
    title: string;
    description?: string;
    order: number;
    videos?: string[];
    lessons: {
      title: string;
      order: number;
      /** The id of the lesson. The server generates one when it is not given. */
      id?: string;
      /** The path of the lesson file, relative to the workspace. */
      filePath?: string;
      codeExamples?: unknown;
      references?: unknown;
    }[];
  }[];
};

/** The path of a lesson file inside the storage bucket. */
export function lessonFilePath(
  workspaceId: string,
  courseId: string,
  lessonId: string,
): string {
  return `${workspaceId}/${courseId}/${lessonId}.md`;
}

@Injectable()
export class CourseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly youtube: YoutubeService,
    /** Sends the bell notice a user gets when a course is assigned to them (E01's one way to notify). */
    private readonly notifications: NotificationsService,
    /**
     * The lesson markdown lives in E04's private bucket. It is optional so that the
     * service can be built without storage (as the unit tests do); the method that
     * needs it refuses to answer when it is missing.
     */
    @Optional()
    private readonly storage?: SupabaseStorageService,
    /** Queues the lesson quizzes of an assigned course (F11). Optional, like the storage, so the unit tests can leave it out. */
    @Optional()
    private readonly aiTasks?: AiTaskService,
  ) {}

  /**
   * The courses of the workspace, newest first, each with the number of trainees it is assigned to.
   *
   * The counts come from ONE grouped query, so the list stays cheap whatever the number of courses.
   */
  async findAll(workspaceId: string) {
    const courses = await this.prisma.course.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });

    const counts = await this.prisma.courseAssignment.groupBy({
      by: ['courseId'],
      where: { workspaceId },
      _count: { _all: true },
    });

    const countByCourse = new Map(
      counts.map((row) => [row.courseId, row._count._all]),
    );

    return courses.map((course) => ({
      ...course,
      assigneeCount: countByCourse.get(course.id) ?? 0,
    }));
  }

  /** The roadmap of a course: the course, its modules (in order) and their lessons. */
  async findOne(workspaceId: string, id: string) {
    const course = await this.prisma.course.findFirst({
      where: { id, workspaceId },
      include: roadmapInclude,
    });
    if (!course) throw new NotFoundException('Course not found');
    return this.withVideos(course);
  }

  async findLesson(workspaceId: string, id: string) {
    const lesson = await this.prisma.lessonContent.findFirst({
      where: { id, workspaceId },
    });
    if (!lesson) throw new NotFoundException('Lesson not found');
    return lesson;
  }

  /**
   * The markdown of one lesson, for the modules that need the lesson text without
   * knowing how it is stored.
   *
   * The lesson markdown lives in E04's private storage bucket, behind the storage
   * service. A caller outside E04 does not have the bucket name, the credential or
   * the path convention, and must not have them: this method is the way in.
   *
   * The course the lesson belongs to comes from the module the lesson is in. It is
   * never taken from the caller, so a caller cannot reach a course of another
   * workspace.
   *
   * `Course.isApproved` is **not** checked here: the lesson of an unapproved course
   * is returned as well. That is intentional — the PM-side generation in E05 works on
   * courses that are still in approval. A caller that only wants approved courses
   * must read `isApproved` on the course itself.
   *
   * A `null` means "not there": there is no such lesson in this workspace, or the
   * lesson has no file yet. It does not throw, because the caller wants to tell
   * "no such lesson" from "the storage is down" — a storage failure keeps its own
   * error and is not turned into a `null`.
   */
  async getLessonContent(workspaceId: string, lessonId: string) {
    const lesson = await this.prisma.lessonContent.findFirst({
      where: { id: lessonId, workspaceId },
      select: {
        id: true,
        title: true,
        filePath: true,
        module: { select: { id: true, courseId: true } },
      },
    });
    if (!lesson) return null;

    // A lesson created by hand can have a file path but no file yet.
    if (!lesson.filePath) return null;

    if (!this.storage) {
      throw new ServiceUnavailableException('File storage is not configured.');
    }

    const markdown = await this.storage.downloadLessonMarkdown(
      lesson.filePath,
    );
    // The file is not there yet: the lesson has no content.
    if (markdown === null) return null;

    // The workspace, the file path and the storage details stay on the server.
    return {
      workspaceId,
      courseId: lesson.module.courseId,
      moduleId: lesson.module.id,
      lessonId: lesson.id,
      title: lesson.title,
      markdown,
    };
  }

  /**
   * Creates a course with its modules and lessons. The ids and the lesson file
   * paths are built on the server, so two workspaces can never share a file.
   */
  async createCourse(workspaceId: string, input: CreateCourseInput) {
    const courseId = input.courseId ?? randomUUID();

    const created = await this.prisma.course.create({
      data: {
        id: courseId,
        workspaceId,
        title: input.title,
        slug: input.slug,
        description: input.description,
        targetSkills: input.targetSkills,
        isApproved: false,
        ...(input.createdById ? { createdById: input.createdById } : {}),
        modules: {
          create: input.modules.map((mod) => ({
            workspaceId,
            title: mod.title,
            description: mod.description,
            order: mod.order,
            videos: mod.videos ?? [],
            lessons: {
              create: mod.lessons.map((lesson) => {
                const lessonId = lesson.id ?? randomUUID();
                return {
                  id: lessonId,
                  workspaceId,
                  title: lesson.title,
                  order: lesson.order,
                  filePath:
                    lesson.filePath ??
                    lessonFilePath(workspaceId, courseId, lessonId),
                  codeExamples: lesson.codeExamples ?? [],
                  references: lesson.references ?? [],
                };
              }),
            },
          })),
        },
      },
      include: {
        modules: {
          include: {
            lessons: true,
          },
        },
      },
    });
    return this.withVideos(created);
  }

  async findBySlug(workspaceId: string, slug: string) {
    const course = await this.prisma.course.findUnique({
      where: { workspaceId_slug: { workspaceId, slug } },
      include: roadmapInclude,
    });
    if (!course) throw new NotFoundException('Course not found');

    return this.withVideos(course);
  }

  async findByTitle(workspaceId: string, title: string) {
    return await this.prisma.course.findUnique({
      where: { workspaceId_title: { workspaceId, title } },
    });
  }

  /**
   * The trainees a course is assigned to: the User id and the name of each one.
   * Only the courses of the caller's workspace are read.
   */
  async listAssignees(workspaceId: string, courseId: string) {
    await this.requireCourse(workspaceId, courseId);

    const assignments = await this.prisma.courseAssignment.findMany({
      where: { workspaceId, courseId },
      orderBy: { assignedAt: 'asc' },
      select: {
        userId: true,
        assignedAt: true,
        dueDate: true,
        user: { select: { name: true } },
      },
    });

    return assignments.map((a) => ({
      userId: a.userId,
      name: a.user.name,
      assignedAt: a.assignedAt,
      dueDate: a.dueDate ? a.dueDate.toISOString().slice(0, 10) : null,
    }));
  }

  /**
   * Assigns a course to a trainee. Assigning the same pair twice is not an error: the existing
   * assignment is kept. The trainee must be an active user of the same workspace.
   *
   * The answer always has the same shape, whether the assignment was just created or already
   * existed, so the caller cannot tell the two apart.
   */
  async assignCourse(
    workspaceId: string,
    courseId: string,
    userId: string,
    assignedById: string,
    dueDate?: string,
  ) {
    const course = await this.requireCourse(workspaceId, courseId);

    const user = await this.prisma.user.findFirst({
      where: { userId, workspaceId },
      select: { userId: true, archivedAt: true },
    });
    if (!user) throw new NotFoundException('User not found');
    if (user.archivedAt)
      throw new BadRequestException('This user is archived.');

    const due = dueDate ? parseDueDate(dueDate) : null;

    const existing = await this.prisma.courseAssignment.findUnique({
      where: { userId_courseId: { userId, courseId } },
      select: assignmentSelect,
    });
    if (existing) return existing;

    try {
      // The assignment and the user's notice are ONE transaction: no notice for an assignment that failed, and no
      // assignment the user is never told about. A repeat assign returned above, so it sends no second notice.
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.courseAssignment.create({
          data: {
            workspaceId,
            courseId,
            userId,
            assignedById,
            source: 'DIRECT',
            ...(due ? { dueDate: due } : {}),
          },
          select: assignmentSelect,
        });
        await this.notifications.notifyUser(tx, {
          workspaceId,
          userId,
          category: 'Course assigned',
          title: 'New course assigned',
          message: `You were assigned the course "${course.title}".${dueDate ? ` Due ${dueDate}.` : ''}`,
          link: `/trainee/roadmap/${courseId}`,
        });
        await this.queueLessonQuizzes(tx, workspaceId, courseId);
        return created;
      }, { maxWait: 10_000, timeout: 30_000 });
    } catch (e: unknown) {
      // Two PMs assigned the same pair at the same time: the unique index caught the second one.
      // The assignment exists, so the existing row is the right answer.
      if (!isPrismaUniqueError(e)) throw e;
      const raced = await this.prisma.courseAssignment.findUnique({
        where: { userId_courseId: { userId, courseId } },
        select: assignmentSelect,
      });
      if (!raced) throw e;
      return raced;
    }
  }

  /**
   * Queues a LESSON_QUIZ task for every lesson of the course that has no quiz yet, in the assignment's transaction.
   * `enqueue` is idempotent, so a course assigned to many users queues each lesson once. A lesson whose last task failed or was
   * cancelled is left alone: a PM retries it on the AI tasks page.
   */
  private async queueLessonQuizzes(tx: Prisma.TransactionClient, workspaceId: string, courseId: string) {
    if (!this.aiTasks) return;
    const lessons = await tx.lessonContent.findMany({
      where: { workspaceId, module: { courseId }, lessonQuizzes: { none: {} } },
      select: { id: true },
      orderBy: [{ module: { order: 'asc' } }, { order: 'asc' }],
    });
    if (lessons.length === 0) return;
    const stuck = await tx.aiTask.findMany({
      where: { workspaceId, kind: 'LESSON_QUIZ', targetId: { in: lessons.map((l) => l.id) }, status: { in: ['FAILED', 'CANCELLED'] } },
      select: { targetId: true },
    });
    const skip = new Set(stuck.map((t) => t.targetId));
    for (const lesson of lessons) {
      if (!skip.has(lesson.id)) await this.aiTasks.enqueue(workspaceId, 'LESSON_QUIZ', lesson.id, tx);
    }
  }

  /**
   * Removes the assignment of a course to a trainee. Removing one that is not there is a 404: the
   * PM asked for something that does not exist.
   */
  async unassignCourse(workspaceId: string, courseId: string, userId: string) {
    await this.requireCourse(workspaceId, courseId);

    const removed = await this.prisma.courseAssignment.deleteMany({
      where: { workspaceId, courseId, userId },
    });
    if (removed.count === 0) {
      throw new NotFoundException('Assignment not found');
    }
  }

  /** The ids of the courses assigned to a trainee. Only their own assignments are read. */
  async findAssignedCourseIds(workspaceId: string, userId: string) {
    const assignments = await this.prisma.courseAssignment.findMany({
      where: { workspaceId, userId },
      orderBy: { assignedAt: 'asc' },
      select: { courseId: true },
    });
    return assignments.map((a) => a.courseId);
  }

  /** The course must exist in the caller's workspace, or the answer is a 404. */
  private async requireCourse(workspaceId: string, courseId: string) {
    const course = await this.prisma.course.findFirst({
      where: { id: courseId, workspaceId },
      select: { id: true, title: true },
    });
    if (!course) throw new NotFoundException('Course not found');
    return course;
  }

  private toUrls(videos: unknown): string[] {
    if (!Array.isArray(videos)) return [];
    return videos
      .map((v) =>
        typeof v === 'string'
          ? v
          : v && typeof v === 'object' && 'videoId' in v
            ? `https://www.youtube.com/watch?v=${String(
                (v as { videoId: unknown }).videoId,
              )}`
            : null,
      )
      .filter((u): u is string => !!u);
  }

  private async withVideos<T extends { modules: unknown[] }>(
    course: T,
  ): Promise<T> {
    const modules = await Promise.all(
      course.modules.map(async (m) => {
        const module = m as { videos?: unknown };
        return {
          ...module,
          videos: await this.youtube.getByUrls(this.toUrls(module.videos)),
        };
      }),
    );
    return { ...course, modules };
  }
}

/** True when Prisma reports a unique constraint violation. */
function isPrismaUniqueError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/**
 * The due date of an assignment, as the UTC midnight of that day.
 *
 * The day must be a real calendar day ("2026-02-30" is not one) and it must not be in the past:
 * an assignment that was due yesterday is never a good idea.
 */
function parseDueDate(dueDate: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    throw new BadRequestException('dueDate must be a date as YYYY-MM-DD.');
  }

  const day = new Date(`${dueDate}T00:00:00.000Z`);
  if (
    Number.isNaN(day.getTime()) ||
    day.toISOString().slice(0, 10) !== dueDate
  ) {
    throw new BadRequestException('dueDate must be a real calendar day.');
  }

  // The start of today, in UTC. The due date is a day, so today is still allowed.
  const today = new Date();
  const startOfToday = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );
  if (day < startOfToday) {
    throw new BadRequestException('dueDate must not be in the past.');
  }

  return day;
}
