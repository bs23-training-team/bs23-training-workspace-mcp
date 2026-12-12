import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { DashboardSector, PmDashboardResponse, TraineeDashboardResponse } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { WEEKEND_DAYS } from '../attendance/calc/constants.js';
import { dayOfWeek, todayDhaka } from '../attendance/calc/dhaka-date.js';
import { LearningService } from '../learning/learning.service.js';
import { userScoreOf, userStatusOf, userTitleOf } from '../ai-assessment/final-assessment-user-view.js';
import type { PmActor, UserActor } from './dashboard.actor.js';
import { DashboardAttendanceReader } from './dashboard.attendance.js';
import { dayKind, evaluationMarks, SECTORS, sectorGrowth, sectorOf, tallyDays } from './dashboard.rules.js';

const ymd = (d: Date): string => d.toISOString().slice(0, 10);
const ymdToDate = (s: string): Date => new Date(`${s}T00:00:00Z`);

/** The figures of the two dashboards. It only reads: no table is written here. */
@Injectable()
export class DashboardService {
  /** Replaceable clock (tests). */
  now: () => Date = () => new Date();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(LearningService) private readonly learning: LearningService,
    @Inject(DashboardAttendanceReader) private readonly attendance: DashboardAttendanceReader,
  ) {}

  /**
   * Scope is every user of the PM's workspace. The sector growth chart reads the monthly snapshots, which average every user of
   * the workspace, so its user counts are the same set.
   */
  async pmDashboard(actor: PmActor): Promise<PmDashboardResponse> {
    const { workspaceId } = actor;
    const today = todayDhaka(this.now());

    const people = await this.prisma.user.findMany({
      where: { workspaceId },
      select: {
        userId: true,
        name: true,
        position: true,
        attendanceMode: true,
        onboardDate: true,
        departureDate: true,
        archivedAt: true,
      },
    });
    const active = people.filter((u) => u.archivedAt === null);
    const ids = active.map((u) => u.userId);
    const mine = { workspaceId, userId: { in: ids } };

    const [
      pendingCourseRequests,
      submissions,
      assignments,
      attempts,
      evaluations,
      snapshots,
      holiday,
      attendanceDays,
      everyone,
    ] = await Promise.all([
      this.prisma.courseRequest.count({ where: { ...mine, status: 'PENDING' } }),
      this.prisma.sprintSubmission.findMany({
        where: { ...mine, date: ymdToDate(today) },
        select: { userId: true },
      }),
      this.prisma.courseAssignment.findMany({ where: mine, select: { userId: true, courseId: true, dueDate: true } }),
      this.prisma.attempt.groupBy({ by: ['userId', 'questionSetId'], where: mine }),
      this.prisma.expertiseVersion.findMany({
        where: { ...mine, status: 'SUBMITTED' },
        orderBy: { version: 'desc' },
        select: { userId: true, score: true, total: true, marksObtained: true, totalMarks: true },
      }),
      this.prisma.sectorSnapshot.findMany({
        where: { workspaceId },
        select: { month: true, sector: true, avgScore: true },
      }),
      this.prisma.publicHoliday.findFirst({ where: { workspaceId, date: ymdToDate(today) }, select: { id: true } }),
      this.attendance.days(workspaceId, active, today, today),
      this.prisma.user.groupBy({ by: ['position'], where: { workspaceId, archivedAt: null }, _count: { _all: true } }),
    ]);

    const questionSets = await this.prisma.questionSet.findMany({
      where: { workspaceId, courseId: { in: assignments.map((a) => a.courseId) }, approvedAt: { not: null } },
      select: { id: true, courseId: true },
    });

    // Course progress is the learning module's rule; it answers for all the assignments in a few queries.
    const progress = await this.learning.getContentProgress(workspaceId, assignments);

    const attempted = new Set(attempts.map((a) => `${a.userId}:${a.questionSetId}`));
    const exams = { submitted: 0, inProgress: 0, overdue: 0 };
    let completed = 0;
    for (const assignment of assignments) {
      const pct = progress.get(`${assignment.userId}:${assignment.courseId}`) ?? 0;
      if (pct === 100) completed++;
      for (const set of questionSets.filter((q) => q.courseId === assignment.courseId)) {
        if (attempted.has(`${assignment.userId}:${set.id}`)) exams.submitted++;
        else if (assignment.dueDate && ymd(assignment.dueDate) < today) exams.overdue++;
        else if (pct > 0) exams.inProgress++;
      }
    }

    const countBySector = (list: { position: string; count: number }[]) =>
      Object.fromEntries(
        SECTORS.map((sector) => [
          sector,
          list.filter((u) => sectorOf(u.position) === sector).reduce((sum, u) => sum + u.count, 0),
        ]),
      ) as Record<DashboardSector, number>;
    const usersPerSector = countBySector(active.map((u) => ({ position: u.position, count: 1 })));

    const eligible = active.filter((u) => ymd(u.onboardDate) <= today);
    const submitted = new Set(submissions.map((s) => s.userId));
    const done = eligible.filter((u) => submitted.has(u.userId)).length;

    // The newest submitted evaluation of each user (the query is ordered by version).
    const seen = new Set<string>();
    const topPerformers = evaluations
      .filter((e) => (seen.has(e.userId) ? false : (seen.add(e.userId), true)))
      .flatMap((e) => {
        const user = active.find((u) => u.userId === e.userId);
        const result = evaluationMarks(e);
        if (!user || !result) return [];
        return [{ userId: e.userId, name: user.name, sector: sectorOf(user.position), ...result }];
      })
      .sort((a, b) => b.marks / b.total - a.marks / a.total || b.marks - a.marks || a.name.localeCompare(b.name))
      .slice(0, 3);

    return {
      today,
      isHoliday: WEEKEND_DAYS.includes(dayOfWeek(today)) || holiday !== null,
      users: { total: people.length, active: active.length, inactive: people.length - active.length },
      sectors: SECTORS.map((sector) => ({ sector, count: usersPerSector[sector] })).filter(
        (s) => s.sector !== 'other' || s.count > 0,
      ),
      pendingCourseRequests,
      attendance: tallyDays([...attendanceDays.values()].flat()),
      topPerformers,
      courses: { active: assignments.length - completed, completed },
      exams,
      sprint: { done, notDone: eligible.length - done, eligible: eligible.length },
      growth: sectorGrowth(
        snapshots.map((s) => ({ month: s.month, sector: s.sector, avgScore: Number(s.avgScore) })),
        countBySector(everyone.map((row) => ({ position: row.position, count: row._count._all }))),
      ),
    };
  }

  /**
   * The caller's final assessments and Progress Checks for the card. The status and the score come from the same rules as the
   * My Progress Check page. Only the newest 5 are listed, and only those the trainee may see a score for are read with their report:
   * the report itself, the marks and the comments never leave this method.
   */
  private async finalAssessmentsOf(workspaceId: string, userId: string): Promise<TraineeDashboardResponse['finalAssessments']> {
    const rows = await this.prisma.finalAssessment.findMany({
      where: { workspaceId, userId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, period: true, courseId: true, status: true, reportConfirmedAt: true, course: { select: { title: true } } },
    });
    const latest = rows.slice(0, 5);
    const confirmed = latest.filter((r) => r.courseId !== null && r.reportConfirmedAt !== null);
    const reports = confirmed.length
      ? new Map((await this.prisma.finalAssessment.findMany({ where: { workspaceId, userId, id: { in: confirmed.map((r) => r.id) } }, select: { id: true, report: true } })).map((r) => [r.id, r.report]))
      : new Map<string, unknown>();
    const statuses = rows.map((r) => userStatusOf({ ...r, report: null }));
    return {
      total: rows.length,
      waiting: statuses.filter((s) => s === 'ASSIGNED' || s === 'IN_PROGRESS').length,
      resultsReady: statuses.filter((s) => s === 'RESULT_READY').length,
      items: latest.map((r) => ({
        id: r.id,
        kind: r.courseId === null ? ('PROGRESS_CHECK' as const) : ('COURSE_FINAL' as const),
        title: userTitleOf({ period: r.period, courseTitle: r.course?.title ?? null }),
        status: userStatusOf({ ...r, report: null }),
        score: userScoreOf({ ...r, report: reports.get(r.id) ?? null }),
      })),
    };
  }

  async traineeDashboard(actor: UserActor): Promise<TraineeDashboardResponse> {
    const { userId, workspaceId } = actor;
    const today = todayDhaka(this.now());
    const monthStart = `${today.slice(0, 7)}-01`;

    // Nothing below depends on another read except the attendance days, which need the user's dates:
    // so the user, the roadmap, the final assessments, the question sets and the attempts all start together.
    const userRead = Promise.resolve(
      this.prisma.user.findFirst({
        where: { userId, workspaceId },
        select: { userId: true, attendanceMode: true, onboardDate: true, departureDate: true },
      }),
    );
    const attendanceRead = userRead.then((found) =>
      found ? this.attendance.days(workspaceId, [found], monthStart, today) : null,
    );
    const [user, roadmap, attendanceDays, finalAssessments, assignedSets, attempts] = await Promise.all([
      userRead,
      this.learning.getRoadmap({ role: 'USER', userId, workspaceId }),
      attendanceRead,
      this.finalAssessmentsOf(workspaceId, userId),
      // The sets of the courses assigned to the caller; the roadmap below keeps only the ones it shows.
      this.prisma.questionSet.findMany({
        where: {
          workspaceId,
          approvedAt: { not: null },
          course: { workspaceId, courseAssignments: { some: { userId, workspaceId } } },
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true, courseId: true, title: true },
      }),
      this.prisma.attempt.findMany({
        where: { workspaceId, userId },
        select: { questionSetId: true, status: true, finalScore: true, objectiveScore: true, objectiveTotal: true },
      }),
    ]);
    if (!user || !attendanceDays) throw new NotFoundException('User not found.');
    const courses = roadmap.courses;
    const sets = assignedSets;

    const inProgress = courses.filter((c) => c.progress.contentPct > 0 && c.progress.contentPct < 100);
    const currentCourse = [...inProgress].sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))[0];
    const nextLesson = currentCourse?.topics
      .flatMap((topic) => topic.lessons.map((lesson) => ({ topic, lesson })))
      .find((x) => !x.lesson.completed);

    // Question sets in the order of the roadmap.
    const ordered = courses.flatMap((course) =>
      sets.filter((s) => s.courseId === course.id).map((set) => ({ set, course })),
    );
    const known = new Set(ordered.map((x) => x.set.id));
    // One rule for both dashboards: every attempt counts as submitted, PENDING_OFFLINE included.
    // Only the average leaves PENDING_OFFLINE out, because it has no score yet.
    const made = attempts.filter((a) => known.has(a.questionSetId));
    const attemptedSets = new Set(made.map((a) => a.questionSetId));
    const scores = made
      .filter((a) => a.status !== 'PENDING_OFFLINE')
      .map((a) => a.finalScore ?? (a.objectiveTotal > 0 ? Math.round((a.objectiveScore / a.objectiveTotal) * 100) : 0));
    const nextSet = ordered.find((x) => !attemptedSets.has(x.set.id));

    const days = attendanceDays.get(userId) ?? [];

    return {
      today,
      courses: {
        total: courses.length,
        completed: courses.filter((c) => c.progress.contentPct === 100).length,
        inProgress: inProgress.length,
        upcoming: courses.filter((c) => c.progress.contentPct === 0).length,
        overall: roadmap.overall.contentPct,
      },
      current: currentCourse
        ? {
            courseId: currentCourse.id,
            title: currentCourse.title,
            pct: currentCourse.progress.contentPct,
            nextUp: nextLesson
              ? { moduleId: nextLesson.topic.id, lessonId: nextLesson.lesson.id, title: nextLesson.lesson.title }
              : null,
          }
        : null,
      assessments: {
        total: ordered.length,
        completed: attemptedSets.size,
        upcoming: ordered.length - attemptedSets.size,
        attempts: made.length,
        average: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
        next: nextSet
          ? {
              setId: nextSet.set.id,
              title: nextSet.set.title.startsWith(nextSet.course.title)
                ? nextSet.set.title
                : `${nextSet.course.title} – ${nextSet.set.title}`,
            }
          : null,
      },
      finalAssessments,
      attendance: {
        ...tallyDays(days),
        from: monthStart,
        notSyncedDays: days.filter((d) => dayKind(d) === 'notSynced' && d.date < today).map((d) => d.date),
      },
    };
  }
}
