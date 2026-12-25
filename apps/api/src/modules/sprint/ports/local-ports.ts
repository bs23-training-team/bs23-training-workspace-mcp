import { Injectable } from '@nestjs/common';
import type { Tx } from './db.js';
import type { XpAwardInput, XpLedgerPort } from './xp-ledger.port.js';
import type { CalendarPort } from './calendar.port.js';
import { isWeekend, previousDaySkippingWeekend } from '../time/org-time.js';

/**
 * The local implementations of the sprint module's ports.
 *
 * Each one writes through the **transaction handle it is given**, so the row it writes and the
 * change it reports succeed or fail together (DS-02.1).
 *
 * The table this writes belongs to another module (`XpEvent` to E09). This module must not write it directly
 * (architecture.md section 3.3, rule 5), so the writes go through `OutboxEvent`, the sanctioned
 * cross-module channel, and the owning module picks them up. When that module ships a real
 * service, the provider in `sprint.module.ts` is swapped and nothing else changes.
 */

/**
 * The outbox event type this module emits. The owning module reads it by type.
 * - `xp.sprint_on_time` -> E09 (growth-core)
 */
const OUTBOX_TYPES = {
  xpOnTimeSprint: 'xp.sprint_on_time',
} as const;

async function writeOutbox(
  tx: Tx,
  workspaceId: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.outboxEvent.create({
    data: { workspaceId, type, payload: payload as never },
  });
}

/**
 * The on-time sprint XP event.
 *
 * The XP amount itself is read from `XpRule.onTimeSprint` by the caller (reading another
 * module's table is allowed); this port only records that the award is due.
 */
@Injectable()
export class OutboxXpLedger implements XpLedgerPort {
  async awardOnTimeSprint(tx: Tx, input: XpAwardInput): Promise<void> {
    await writeOutbox(tx, input.workspaceId, OUTBOX_TYPES.xpOnTimeSprint, {
      userId: input.userId,
      day: input.day,
      amount: input.amount,
      submissionId: input.submissionId,
      source: 'ON_TIME_SPRINT',
      // The key E09 uses to make the award once.
      key: `sprint:${input.userId}:${input.day}`,
    });
  }
}

/**
 * The working-day rule.
 *
 * The weekend (Friday and Saturday) is settled and lives in `time/org-time.ts`. The public
 * holiday part is E07's, and E07's module is still an empty skeleton, so the holiday lookup
 * reads the `PublicHoliday` table directly — reading another module's table is allowed
 * (architecture.md section 3.3, rule 5). When E07 ships its calendar service, this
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
