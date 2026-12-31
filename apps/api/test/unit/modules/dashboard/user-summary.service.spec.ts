import { describe, expect, it, vi } from 'vitest';
import { UserSummaryService } from '../../../../src/modules/dashboard/user-summary.service.js';

const PM = { pmId: 'PM001', workspaceId: 'ws1' };
/** Wednesday 2 December 2026, noon in Dhaka. */
const NOW = new Date('2026-12-02T06:00:00Z');
const date = (s: string) => new Date(`${s}T00:00:00Z`);
const day = (status: string, lateMinutes = 0) => ({ date: '2026-12-01', kind: 'WORKING', status, lateMinutes });

function setup() {
  const prisma = {
    user: {
      findMany: vi.fn().mockResolvedValue([
        { userId: 'BS1', attendanceMode: 'ONLINE', onboardDate: date('2026-11-01'), departureDate: null },
        { userId: 'BS2', attendanceMode: 'PHYSICAL', onboardDate: date('2026-11-01'), departureDate: null },
      ]),
    },
    sprintTask: { findMany: vi.fn().mockResolvedValue([{ userId: 'BS1', done: true }]) },
    sprintSubmission: { findMany: vi.fn().mockResolvedValue([{ userId: 'BS1', date: date('2026-12-01') }]) },
    publicHoliday: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const learning = {
    getRoadmap: vi.fn(async ({ userId }: { userId: string }) =>
      userId === 'BS1'
        ? { courses: [{ progress: { contentPct: 100 } }, { progress: { contentPct: 50 } }], overall: { contentPct: 75, masteryPct: 0 } }
        : { courses: [], overall: { contentPct: 0, masteryPct: 0 } },
    ),
  };
  const attendance = {
    days: vi.fn().mockResolvedValue(new Map([['BS1', [day('PRESENT'), day('PRESENT', 10), day('ABSENT'), day('LEAVE')]]])),
  };
  const service = new UserSummaryService(prisma as never, learning as never, attendance as never);
  service.now = () => NOW;
  return { service, prisma, learning, attendance };
}

describe('UserSummaryService.summaries', () => {
  it('answers the three figures for each user, in the order asked', async () => {
    const { service } = setup();
    const result = await service.summaries(PM, ['BS2', 'BS1']);

    expect(result.items.map((i) => i.userId)).toEqual(['BS2', 'BS1']);
    const bs1 = result.items[1]!;
    expect(bs1.courses).toEqual({ total: 2, completed: 1, overallPct: 75 });
    expect(bs1.attendance).toEqual({ attended: 2, absent: 1, leave: 1, notSynced: 0, rate: 67 });
    expect(bs1.sprint).toMatchObject({ submittedDays: 1, tasks: 1, tasksDone: 1 });
  });

  it('answers zeros for a user with no course, no attendance and no sprint', async () => {
    const { service } = setup();
    const bs2 = (await service.summaries(PM, ['BS1', 'BS2'])).items[1]!;

    expect(bs2.courses).toEqual({ total: 0, completed: 0, overallPct: 0 });
    expect(bs2.attendance).toEqual({ attended: 0, absent: 0, leave: 0, notSynced: 0, rate: null });
    expect(bs2.sprint).toMatchObject({ submittedDays: 0, tasks: 0 });
  });

  it('reads only active users of the PM workspace, and every read is filtered by workspace', async () => {
    const { service, prisma, attendance } = setup();
    await service.summaries(PM, ['BS1', 'BS2']);

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'ws1', archivedAt: null, userId: { in: ['BS1', 'BS2'] } } }),
    );
    for (const read of [prisma.sprintTask.findMany, prisma.sprintSubmission.findMany, prisma.publicHoliday.findMany]) {
      expect(read.mock.calls[0]![0].where.workspaceId).toBe('ws1');
    }
    expect(prisma.sprintTask.findMany.mock.calls[0]![0].where.deletedAt).toBeNull();
    expect(attendance.days).toHaveBeenCalledWith('ws1', expect.any(Array), '2026-12-01', '2026-12-02');
  });

  it('answers an empty list, and reads nothing else, when no user is found', async () => {
    const { service, prisma, learning } = setup();
    prisma.user.findMany.mockResolvedValue([]);

    expect(await service.summaries(PM, ['NOPE'])).toEqual({ items: [] });
    expect(prisma.sprintTask.findMany).not.toHaveBeenCalled();
    expect(learning.getRoadmap).not.toHaveBeenCalled();
  });

  it('reads the roadmaps in small batches, never all at once', async () => {
    const { service, prisma, learning } = setup();
    const many = Array.from({ length: 12 }, (_, i) => ({
      userId: `BS${i}`,
      attendanceMode: 'ONLINE',
      onboardDate: date('2026-11-01'),
      departureDate: null,
    }));
    prisma.user.findMany.mockResolvedValue(many);
    let running = 0;
    let peak = 0;
    learning.getRoadmap.mockImplementation(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 1));
      running -= 1;
      return { courses: [], overall: { contentPct: 0, masteryPct: 0 } };
    });

    await service.summaries(PM, many.map((u) => u.userId));

    expect(learning.getRoadmap).toHaveBeenCalledTimes(12);
    expect(peak).toBeLessThanOrEqual(5);
  });
});
