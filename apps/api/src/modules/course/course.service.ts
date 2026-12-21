import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { titleKey } from './course-title.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { assertModuleUnlocked, learnerModuleLocks } from './module-unlock.js';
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

  /**
   * A trainee reads a course (and its lessons) only when it is assigned to them: 404 otherwise, the same answer as for a course that
   * does not exist, so the answer does not say which ids are real. PM views never call this. Answers the due date of the assignment
   * (YYYY-MM-DD or null), so the learner view needs no second read.
   */
  async assertAssignedTo(workspaceId: string, userId: string, courseId: string): Promise<{ dueDate: string | null }> {
    const assignment = await this.prisma.courseAssignment.findFirst({
      where: { workspaceId, userId, courseId },
      select: { dueDate: true },
    });
    if (!assignment) throw new NotFoundException('Course not found');
    return { dueDate: assignment.dueDate ? assignment.dueDate.toISOString().slice(0, 10) : null };
  }

  /** The course a module belongs to, in this workspace; null when there is no such module. */
  async courseIdOfModule(workspaceId: string, moduleId: string): Promise<string | null> {
    const module = await this.prisma.courseModule.findFirst({ where: { id: moduleId, workspaceId }, select: { courseId: true } });
    return module?.courseId ?? null;
  }

  /** Refuses (403) a learner who asks for a module they have not unlocked yet. PM views never call this. */
  async assertModuleUnlockedFor(workspaceId: string, userId: string, moduleId: string) {
    await assertModuleUnlocked(this.prisma, workspaceId, userId, moduleId);
  }

  /** The course as a learner sees it: every module says whether it is still locked and whether all its lessons are complete. The modules stay in the answer; their content does not. */
  async withLocks<T extends { id: string; modules: { id: string }[] }>(workspaceId: string, userId: string, course: T) {
    const { unlocked, complete } = await learnerModuleLocks(this.prisma, workspaceId, userId, course.id);
    return {
      ...course,
      modules: course.modules.map((module) => ({ ...module, locked: !unlocked.has(module.id), completed: complete.has(module.id) })),
    };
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

  /** The courses of the workspace whose title has one of these keys (see `titleKey`). One query, matched in memory; the newest course wins a key. */
  async findByNormalizedTitles(workspaceId: string, keys: string[]) {
    const wanted = new Set(keys);
    const courses = await this.prisma.course.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, finalAssessmentDurationMin: true },
    });
    const found = new Map<string, (typeof courses)[number]>();
    for (const course of courses) {
      const key = titleKey(course.title);
      if (wanted.has(key) && !found.has(key)) found.set(key, course);
    }
    return found;
  }

  /** For each of these courses, the User ids it is assigned to. One query. */
  async assignedUserIds(workspaceId: string, courseIds: string[]) {
    const byCourse = new Map<string, Set<string>>(courseIds.map((id) => [id, new Set<string>()]));
    if (courseIds.length === 0) return byCourse;
    const rows = await this.prisma.courseAssignment.findMany({
      where: { workspaceId, courseId: { in: courseIds } },
      select: { courseId: true, userId: true },
    });
    for (const row of rows) byCourse.get(row.courseId)?.add(row.userId);
    return byCourse;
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
    tx?: Prisma.TransactionClient,
  ) {
    const db = tx ?? this.prisma;
    const course = await this.requireCourse(workspaceId, courseId);

    const user = await db.user.findFirst({
      where: { userId, workspaceId },
      select: { userId: true, archivedAt: true },
    });
    if (!user) throw new NotFoundException('User not found');
    if (user.archivedAt)
      throw new BadRequestException('This user is archived.');

    const due = dueDate ? parseDueDate(dueDate) : null;

    const existing = await db.courseAssignment.findUnique({
      where: { userId_courseId: { userId, courseId } },
      select: assignmentSelect,
    });
    if (existing) return existing;

    // A course is complete only with its final assessment: until the agent has written it, nobody can be assigned.
    const written = await db.course.findFirst({
      where: { id: courseId, workspaceId },
      select: { finalAssessmentDurationMin: true },
    });
    if (written?.finalAssessmentDurationMin == null) {
      throw new ConflictException("This course's final assessment is not written yet.");
    }

    const create = async (client: Prisma.TransactionClient) => {
      const created = await client.courseAssignment.create({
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
      await this.notifications.notifyUser(client, {
        workspaceId,
        userId,
        category: 'Course assigned',
        title: 'New course assigned',
        message: `You were assigned the course "${course.title}".${dueDate ? ` Due ${dueDate}.` : ''}`,
        link: `/trainee/roadmap/${courseId}`,
      });
      return created;
    };
    // Inside the caller's transaction a unique-index race cannot be answered here (the transaction would be aborted): it rolls back.
    if (tx) return await create(tx);

    try {
      // The assignment and the user's notice are ONE transaction: no notice for an assignment that failed, and no
      // assignment the user is never told about. A repeat assign returned above, so it sends no second notice.
      return await this.prisma.$transaction(create);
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
