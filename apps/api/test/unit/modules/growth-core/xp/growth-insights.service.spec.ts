import { GrowthInsightsService } from '../../../../../src/modules/growth-core/xp/growth-insights.service.js';

describe('GrowthInsightsService', () => {
  it('reads only the caller, sorts the sources and lists the XP of received kudos', async () => {
    const week = [{ date: '2026-11-15', state: 'DONE' }];
    const groupBy = vi.fn().mockResolvedValue([
      { source: 'KUDOS', _sum: { amount: 10 } },
      { source: 'MANUAL_ADJUSTMENT', _sum: { amount: 0 } },
      { source: 'ON_TIME_SPRINT', _sum: { amount: 60 } },
    ]);
    const findMany = vi.fn().mockResolvedValue([{ kudosId: 'k1', amount: 5 }]);
    const weekOf = vi.fn().mockResolvedValue(week);
    const service = new GrowthInsightsService(
      { xpEvent: { groupBy, findMany } } as never,
      { weekOf } as never,
      { now: () => new Date('2026-11-18T19:00:00Z') }, // already the 19th in Dhaka
    );

    await expect(service.forUser('ws1', 'U1')).resolves.toEqual({
      week,
      xpBySource: [
        { source: 'ON_TIME_SPRINT', xp: 60 },
        { source: 'KUDOS', xp: 10 },
      ],
      kudosXp: [{ kudosId: 'k1', xp: 5 }],
    });
    expect(weekOf).toHaveBeenCalledWith('ws1', 'U1', '2026-11-19');
    expect(groupBy.mock.calls[0]![0].where).toEqual({ workspaceId: 'ws1', userId: 'U1', status: 'AWARDED' });
    expect(findMany.mock.calls[0]![0].where).toMatchObject({ workspaceId: 'ws1', userId: 'U1', source: 'KUDOS' });
  });
});
