import type { CalendarSourcePort } from '../ports/calendar-source.port.js';
import type { Db } from '../ports/db.js';
import { addDays, type DayString } from '../time/org-time.js';

const dayOf = (date: Date): DayString => date.toISOString().slice(0, 10);

/**
 * The days that neither count toward nor break a user's streak, read from the attendance
 * module's (attendance) tables: the workspace's public holidays and every day of the user's approved
 * leave, of any leave type (FR-GRW-35). Pending and declined leave freeze nothing. Read only
 * (docs/architecture.md §3.3 rule 5): growth-core never writes attendance data. PM streak
 * freezes are growth-core's own data and are added by the streak service.
 */
export class PrismaCalendarSource implements CalendarSourcePort {
  async frozenDays(db: Db, userId: string, workspaceId: string): Promise<Set<DayString>> {
    const [holidays, leaves] = await Promise.all([
      db.publicHoliday.findMany({ where: { workspaceId }, select: { date: true } }),
      db.leaveRequest.findMany({
        where: { workspaceId, userId, status: 'APPROVED' },
        select: { startDate: true, endDate: true },
      }),
    ]);
    const days = new Set<DayString>(holidays.map((h) => dayOf(h.date)));
    for (const leave of leaves) {
      const last = dayOf(leave.endDate);
      for (let day = dayOf(leave.startDate); day <= last; day = addDays(day, 1)) {
        days.add(day);
      }
    }
    return days;
  }
}
