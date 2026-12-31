import { Injectable } from '@nestjs/common';
import type { Tx } from './db.js';
import type { CalendarPort } from './calendar.port.js';
import { isWeekend, previousDaySkippingWeekend } from '../time/org-time.js';

/**
 * The working-day rule.
 *
 * The weekend (Friday and Saturday) is settled and lives in `time/org-time.ts`. The public
 * holiday part is the attendance module's, and the attendance module is still an empty skeleton, so the holiday lookup
 * reads the `PublicHoliday` table directly — reading another module's table is allowed
 * (architecture.md section 3.3, rule 5). When attendance ships its calendar service, this
 * implementation is swapped for one that calls it.
 */
@Injectable()
export class PrismaCalendar implements CalendarPort {
  /**
   * The last working day strictly before `day`: the previous day, skipping Friday and
   * Saturday, then skipping any public holiday.
   */
  async previousWorkingDay(tx: Tx, workspaceId: string, day: string): Promise<string | null> {
    let candidate = previousDaySkippingWeekend(day);
    // A public holiday can fall on any day, so keep stepping back until the day is free.
    // The weekend is already excluded, so only a holiday can stop the walk here.
    for (let guard = 0; guard < 366; guard += 1) {
      if (!(await this.isPublicHoliday(tx, workspaceId, candidate))) return candidate;
      candidate = previousDaySkippingWeekend(candidate);
    }
    return null;
  }

  async isWorkingDay(tx: Tx, workspaceId: string, day: string): Promise<boolean> {
    if (isWeekend(day)) return false;
    return !(await this.isPublicHoliday(tx, workspaceId, day));
  }

  private async isPublicHoliday(tx: Tx, workspaceId: string, day: string): Promise<boolean> {
    const asDate = new Date(`${day}T00:00:00Z`);
    const row = await tx.publicHoliday.findFirst({
      where: { workspaceId, date: asDate },
      select: { id: true },
    });
    return row !== null;
  }
}
