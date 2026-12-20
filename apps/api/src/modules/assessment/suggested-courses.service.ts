import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AssignSuggestedCourseResponse, DismissSuggestedCourseResponse, SuggestedCoursesResponse } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AiCourseService } from '../course/ai-course.service.js';
import { titleKey } from '../course/course-title.js';
import { CourseService } from '../course/course.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { groupSuggestions, withoutAssigned } from './suggested-courses.js';

/** The most suggestions one request reads. */
const SUGGESTION_ROWS_MAX = 2000;

/**
 * The PM's suggested courses board. Course, draft and assignment facts come from the course module's services; only the
 * Recommendation table (this module's own) is read and written here.
 */
@Injectable()
export class SuggestedCoursesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly courses: CourseService,
    private readonly drafts: AiCourseService,
  ) {}

  /**
   * Recommendations that are still SUGGESTED, of trainees who are not archived, in the PM's workspace. With `approvedFor`, the ones
   * already approved for that course count too, so repeating an assign request is not refused.
   */
  private suggestedRows(workspaceId: string, userIds?: string[], approvedFor?: string) {
    return this.prisma.recommendation.findMany({
      where: {
        workspaceId,
        ...(approvedFor
          ? { OR: [{ status: 'SUGGESTED' as const }, { status: 'APPROVED' as const, courseId: approvedFor }] }
          : { status: 'SUGGESTED' as const }),
        proposedTitle: { not: null },
        user: { workspaceId, archivedAt: null },
        ...(userIds ? { userId: { in: userIds } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: SUGGESTION_ROWS_MAX,
      select: { id: true, status: true, userId: true, proposedTitle: true, proposedSkill: true, priority: true, user: { select: { name: true } } },
    });
  }

  /** One item per normalized title: five queries however many trainees and suggestions there are. */
  async list(actor: AuthUserPayload): Promise<SuggestedCoursesResponse> {
    const { workspaceId } = actor;
    const rows = await this.suggestedRows(workspaceId);
    const keys = [...new Set(rows.map((row) => titleKey(row.proposedTitle ?? '')).filter(Boolean))];
    if (keys.length === 0) return { items: [] };
    const [courses, drafts] = await Promise.all([
      this.courses.findByNormalizedTitles(workspaceId, keys),
      this.drafts.openDraftsByKeys(workspaceId, keys),
    ]);
    const assigned = await this.courses.assignedUserIds(workspaceId, [...courses.values()].map((course) => course.id));
    const shown = withoutAssigned(
      rows.map((row) => ({
        userId: row.userId,
        name: row.user.name,
        proposedTitle: row.proposedTitle ?? '',
        proposedSkill: row.proposedSkill,
        priority: row.priority,
      })),
      courses,
      assigned,
    );
    const items = groupSuggestions({
      rows: shown,
      courses,
      drafts,
      assigned,
    });
    return { items };
  }

  /**
   * Assigns one suggested course to several trainees in one transaction, and marks their matching suggestions APPROVED with the course
   * linked. Refuses (400) a user who is not an active trainee with a suggestion for this course, and (409) a course without its final
   * assessment, so no assignment fails halfway.
   */
  async assign(actor: AuthUserPayload, input: { courseId: string; userIds: string[]; dueDate?: string }): Promise<AssignSuggestedCourseResponse> {
    const { workspaceId, sub: pmId } = actor;
    const recipients = await this.suggestedRows(workspaceId, input.userIds, input.courseId);
    const keys = [...new Set(recipients.map((row) => titleKey(row.proposedTitle ?? '')).filter(Boolean))];
    const course = [...(await this.courses.findByNormalizedTitles(workspaceId, keys)).values()].find((found) => found.id === input.courseId);
    const matching = course ? recipients.filter((row) => titleKey(row.proposedTitle ?? '') === titleKey(course.title)) : [];
    const recipientIds = new Set(matching.map((row) => row.userId));
    if (!course || input.userIds.some((userId) => !recipientIds.has(userId))) {
      throw new BadRequestException('Every trainee must have this course suggested to them.');
    }
    if (course.finalAssessmentDurationMin === null) {
      throw new ConflictException("This course's final assessment is not written yet.");
    }

    // Read before the transaction: "skipped" is approximate when two assigns race. assignCourse is idempotent, so a race never
    // makes a duplicate row; it can only make `assigned` and `skipped` differ by the trainees both requests handled.
    const already = (await this.courses.assignedUserIds(workspaceId, [course.id])).get(course.id) ?? new Set<string>();
    const toAssign = input.userIds.filter((userId) => !already.has(userId));

    await this.prisma.$transaction(async (tx) => {
      for (const userId of toAssign) {
        await this.courses.assignCourse(workspaceId, course.id, userId, pmId, input.dueDate, tx);
      }
      await tx.recommendation.updateMany({
        where: { id: { in: matching.filter((row) => row.status === 'SUGGESTED').map((row) => row.id) }, workspaceId, status: 'SUGGESTED' },
        data: { courseId: course.id, status: 'APPROVED', approvedById: pmId, approvedAt: new Date() },
      });
    });
    return { assigned: toAssign.length, skipped: input.userIds.length - toAssign.length };
  }

  /**
   * Takes one suggested course (a card of the board, named by its normalized title) off the board: every SUGGESTED row of that title in
   * the workspace becomes DISMISSED. Nothing else changes: the trainees still see their suggestions, and a course that exists stays.
   * 404 for a title that is not on the board, 409 while an agent is writing the course.
   */
  async dismiss(actor: AuthUserPayload, key: string): Promise<DismissSuggestedCourseResponse> {
    const { workspaceId } = actor;
    const rows = await this.prisma.recommendation.findMany({
      where: { workspaceId, status: 'SUGGESTED', proposedTitle: { not: null } },
      take: SUGGESTION_ROWS_MAX,
      select: { id: true, proposedTitle: true },
    });
    const ids = rows.filter((row) => titleKey(row.proposedTitle ?? '') === key).map((row) => row.id);
    if (key === '' || ids.length === 0) throw new NotFoundException('This suggested course is not on the board.');
    if ((await this.drafts.openDraftsByKeys(workspaceId, [key])).has(key)) {
      throw new ConflictException('This course is being written. Cancel it first, then dismiss it.');
    }
    const { count } = await this.prisma.recommendation.updateMany({
      where: { id: { in: ids }, workspaceId, status: 'SUGGESTED' },
      data: { status: 'DISMISSED' },
    });
    return { dismissed: count };
  }
}
