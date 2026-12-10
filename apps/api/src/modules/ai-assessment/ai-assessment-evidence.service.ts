import { Injectable, NotFoundException } from '@nestjs/common';
import type { AiAssessmentPeriod, AiAssessmentSetup } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';

const PERIOD_DAYS: Record<AiAssessmentPeriod, number> = { WEEKLY: 7, MONTHLY: 30 };
const MAX_TASKS = 40;
const MAX_COURSE_TOPICS = 4;

export interface AssessmentWork {
  periodStart: string;
  periodEnd: string;
  taskCount: number;
  courseCount: number;
  /** The user, the topics and the work, in the shape the question prompt reads. */
  setup: Pick<AiAssessmentSetup, 'candidate' | 'topics' | 'topicExperience'>;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const dayText = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
/** Whole days from the join date to the end of the period (never negative). */
const daysSince = (from: Date, to: Date) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));

/**
 * Reads what one user did in the last week or month: the sprint tasks and the courses (assigned or with lessons finished).
 * Read only. TODO: ask E06 (sprint) and E05 (learning) for these through their exported services; until then the two reads
 * are kept here on purpose, like the report aggregator does (docs/architecture.md section 3).
 * Reading is limited to the users of the PM's workspace, checked here before anything is read, so no route can skip it.
 */
@Injectable()
export class AiAssessmentEvidenceService {
  constructor(private readonly prisma: PrismaService) {}

  async readWork(pm: { pmId: string; workspaceId: string }, userId: string, period: AiAssessmentPeriod, today: Date): Promise<AssessmentWork> {
    // Only a user of the PM's workspace who is not archived; anyone else is "not found". Nothing is read or sent to the AI before this.
    const user = await this.prisma.user.findFirst({
      where: { workspaceId: pm.workspaceId, userId, archivedAt: null },
      select: { userId: true, name: true, onboardDate: true },
    });
    if (!user) throw new NotFoundException('User not found.');

    const { workspaceId } = pm;
    const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    const start = new Date(end.getTime() - (PERIOD_DAYS[period] - 1) * 86_400_000);
    const endInclusive = new Date(end.getTime() + 86_399_999);

    const [tasks, assignments, lessons] = await Promise.all([
      this.prisma.sprintTask.findMany({
        where: { workspaceId, userId, deletedAt: null, date: { gte: start, lte: end } },
        select: { title: true, description: true, done: true, blocker: true },
        orderBy: { date: 'asc' },
        take: MAX_TASKS,
      }),
      this.prisma.courseAssignment.findMany({
        where: { workspaceId, userId, assignedAt: { lte: endInclusive } },
        select: { assignedAt: true, course: { select: { id: true, title: true, targetSkills: true, modules: { select: { title: true, lessons: { select: { id: true, title: true } } } } } } },
      }),
      this.prisma.lessonProgress.findMany({
        where: { workspaceId, userId, completedAt: { gte: start, lte: endInclusive } },
        select: { lessonId: true },
      }),
    ]);

    const finished = new Set(lessons.map((l) => l.lessonId));
    // The period's courses are the ones the user worked on in it: a lesson finished in the period.
    const courses = assignments.filter((a) => a.course.modules.some((m) => m.lessons.some((l) => finished.has(l.id))));

    const lines: string[] = [];
    if (tasks.length > 0) {
      lines.push('Sprint tasks in the period:');
      for (const t of tasks) {
        const desc = t.description.trim().slice(0, 160);
        lines.push(`- ${t.title.trim()}${desc ? `: ${desc}` : ''} (${t.done ? 'done' : 'not done'}${t.blocker.trim() ? `, blocker: ${t.blocker.trim().slice(0, 80)}` : ''})`);
      }
    }
    if (courses.length > 0) {
      lines.push('Courses the user worked on in the period (lessons finished in the period):');
      for (const a of courses) {
        const total = a.course.modules.reduce((n, m) => n + m.lessons.length, 0);
        const done = a.course.modules.flatMap((m) => m.lessons.filter((l) => finished.has(l.id)).map((l) => `${m.title.trim()} > ${l.title.trim()}`));
        const status = done.length >= total ? 'completed' : `${done.length}/${total} lessons`;
        lines.push(`- ${a.course.title} (${status})${a.course.targetSkills.length ? `, skills: ${a.course.targetSkills.slice(0, 5).join(', ')}` : ''}`);
        for (const l of done.slice(0, 12)) lines.push(`    * ${l}`);
      }
    }
    if (tasks.length === 0 && courses.length === 0) {
      lines.push('No sprint task and no course in this period.');
    }

    const topics = [...new Set(courses.map((a) => a.course.title.slice(0, 120)))].slice(0, MAX_COURSE_TOPICS);
    if (tasks.length > 0) topics.push('Sprint work');

    return {
      periodStart: iso(start),
      periodEnd: iso(end),
      taskCount: tasks.length,
      courseCount: courses.length,
      setup: {
        candidate: { fullName: user.name, employeeId: user.userId, totalExperience: dayText(daysSince(user.onboardDate, end)) },
        topics: topics.length > 0 ? topics : ['Sprint work'],
        topicExperience: lines.join('\n').slice(0, 2900),
      },
    };
  }
}
