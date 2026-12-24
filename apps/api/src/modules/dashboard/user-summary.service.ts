import { Inject, Injectable } from '@nestjs/common';
import type { UserProgressSummary, UserProgressSummaryResponse } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { todayDhaka } from '../attendance/calc/dhaka-date.js';
import { LearningService } from '../learning/learning.service.js';
import type { PmActor } from './dashboard.actor.js';
import { DashboardAttendanceReader } from './dashboard.attendance.js';
import { tallyDays } from './dashboard.rules.js';
import { sprintSummary, sprintWindowStart } from './user-summary.rules.js';

const ymd = (d: Date): string => d.toISOString().slice(0, 10);
const ymdToDate = (s: string): Date => new Date(`${s}T00:00:00Z`);
/** The learning module answers for one learner at a time; a few at once keeps the database pool free. */
const ROADMAP_BATCH = 5;

/**
 * The three figures of the PM "All Users" table that belong to other modules: course progress, attendance this month
 * and the sprint of the last two weeks. It only reads. Like the user list, it is open to every PM for every active
 * user of the workspace (decision of 2026-11-24, docs/architecture.md section 4.3).
 */
@Injectable()
export class UserSummaryService {
  /** Replaceable clock (tests). */
  now: () => Date = () => new Date();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(LearningService) private readonly learning: LearningService,
    @Inject(DashboardAttendanceReader) private readonly attendance: DashboardAttendanceReader,
  ) {}

  async summaries(actor: PmActor, userIds: string[]): Promise<UserProgressSummaryResponse> {
    const { workspaceId } = actor;
    const today = todayDhaka(this.now());
    const monthStart = `${today.slice(0, 7)}-01`;
    const sprintFrom = sprintWindowStart(today);

    const found = await this.prisma.user.findMany({
      where: { workspaceId, archivedAt: null, userId: { in: userIds } },
      select: { userId: true, attendanceMode: true, onboardDate: true, departureDate: true },
    });
    if (found.length === 0) return { items: [] };
    const ids = found.map((u) => u.userId);
    const window = { gte: ymdToDate(sprintFrom), lte: ymdToDate(today) };

    const [tasks, submissions, holidays, days] = await Promise.all([
      this.prisma.sprintTask.findMany({
        where: { workspaceId, userId: { in: ids }, date: window, deletedAt: null },
        select: { userId: true, done: true },
      }),
      this.prisma.sprintSubmission.findMany({
        where: { workspaceId, userId: { in: ids }, date: window },
        select: { userId: true, date: true },
      }),
      this.prisma.publicHoliday.findMany({ where: { workspaceId, date: window }, select: { date: true } }),
      this.attendance.days(workspaceId, found, monthStart, today),
    ]);
    const holidayDays = new Set(holidays.map((h) => ymd(h.date)));

    const courses = new Map<string, UserProgressSummary['courses']>();
    for (let i = 0; i < ids.length; i += ROADMAP_BATCH) {
      await Promise.all(
        ids.slice(i, i + ROADMAP_BATCH).map(async (userId) => {
          const roadmap = await this.learning.getRoadmap({ role: 'USER', userId, workspaceId });
          courses.set(userId, {
            total: roadmap.courses.length,
            completed: roadmap.courses.filter((c) => c.progress.contentPct === 100).length,
            overallPct: roadmap.courses.length ? roadmap.overall.contentPct : 0,
          });
        }),
      );
    }

    const items = found.map((user): UserProgressSummary => {
      const tally = tallyDays(days.get(user.userId) ?? []);
      return {
        userId: user.userId,
        courses: courses.get(user.userId) ?? { total: 0, completed: 0, overallPct: 0 },
        attendance: {
          attended: tally.present + tally.late + tally.wfh,
          absent: tally.absent,
          leave: tally.leave,
          notSynced: tally.notSynced,
          rate: tally.rate,
        },
        sprint: sprintSummary({
          today,
          onboardDate: ymd(user.onboardDate),
          holidays: holidayDays,
          submittedDates: submissions.filter((s) => s.userId === user.userId).map((s) => ymd(s.date)),
          tasks: tasks.filter((t) => t.userId === user.userId),
        }),
      };
    });
    // The order the PM asked for, which is the order of the table.
    items.sort((a, b) => userIds.indexOf(a.userId) - userIds.indexOf(b.userId));
    return { items };
  }
}
