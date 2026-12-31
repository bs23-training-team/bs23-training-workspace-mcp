import { PrismaCalendar } from '../../../../../src/modules/sprint/ports/local-ports.js';
import type { Tx } from '../../../../../src/modules/sprint/ports/db.js';

/**
 * The local port implementation: the working-day rule. The fake transaction below answers the
 * public holiday lookup instead of touching a database.
 */

const fakeTx = () => {
  const holidays: string[] = [];
  const tx = {
    publicHoliday: {
      findFirst: async ({
        where,
      }: {
        where: { workspaceId: string; date: Date };
      }) => {
        const day = where.date.toISOString().slice(0, 10);
        return holidays.includes(day) ? { id: 'holiday-1' } : null;
      },
    },
  };
  return { tx: tx as unknown as Tx, holidays };
};

describe('PrismaCalendar', () => {
  const calendar = new PrismaCalendar();

  it('steps back over the weekend: Friday and Saturday are not working days', async () => {
    const { tx } = fakeTx();
    // Sunday -> Thursday (Friday and Saturday are skipped)
    expect(await calendar.previousWorkingDay(tx, 'w1', '2026-11-29')).toBe('2026-11-26');
    // Monday -> Sunday (Sunday IS a working day)
    expect(await calendar.previousWorkingDay(tx, 'w1', '2026-11-30')).toBe('2026-11-29');
  });

  it('steps back over a public holiday as well (E-12)', async () => {
    const { tx, holidays } = fakeTx();
    holidays.push('2026-11-26');
    // Thursday is a holiday, so the previous working day is Wednesday
    expect(await calendar.previousWorkingDay(tx, 'w1', '2026-11-27')).toBe('2026-11-25');
  });

  it('knows which days are working days', async () => {
    const { tx } = fakeTx();
    expect(await calendar.isWorkingDay(tx, 'w1', '2026-11-23')).toBe(true); // Monday
    expect(await calendar.isWorkingDay(tx, 'w1', '2026-11-27')).toBe(false); // Friday
    expect(await calendar.isWorkingDay(tx, 'w1', '2026-11-28')).toBe(false); // Saturday
    expect(await calendar.isWorkingDay(tx, 'w1', '2026-11-29')).toBe(true); // Sunday
  });

  it('knows a public holiday is not a working day', async () => {
    const { tx, holidays } = fakeTx();
    holidays.push('2026-11-23');
    expect(await calendar.isWorkingDay(tx, 'w1', '2026-11-23')).toBe(false);
  });
});
