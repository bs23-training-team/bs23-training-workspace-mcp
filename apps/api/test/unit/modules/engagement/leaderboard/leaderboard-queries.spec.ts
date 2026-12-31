import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import type { ClockPort, LevelsPort, XpLedger } from '../../../../../src/modules/growth-core/index.js';
import { LeaderboardService } from '../../../../../src/modules/engagement/leaderboard/leaderboard.service.js';

// The board reads the workspace's levels once, however many people are on it.
function setup(count: number) {
  const calls = { levelsActive: 0, levelFor: 0, awardedTotals: 0, users: 0 };
  const people = Array.from({ length: count }, (_, i) => ({
    userId: `U${i}`,
    name: `Person ${i}`,
    leaderboardPreference: null,
  }));
  const prisma = {
    user: {
      findMany: async () => {
        calls.users += 1;
        return people;
      },
      findFirst: async () => ({ userId: 'U0' }),
    },
  } as unknown as PrismaService;
  const ledger = {
    awardedTotals: async () => {
      calls.awardedTotals += 1;
      return new Map(people.map((p, i) => [p.userId, i * 40]));
    },
  } as unknown as XpLedger;
  const levels = {
    active: async () => {
      calls.levelsActive += 1;
      return [
        { id: 'l1', name: 'Rookie', minXp: 0 },
        { id: 'l2', name: 'Builder', minXp: 100 },
      ];
    },
    levelFor: async () => {
      calls.levelFor += 1;
      return null;
    },
  } as unknown as LevelsPort;
  const clock = { now: () => new Date('2026-11-18T10:00:00Z') } as ClockPort;
  return { calls, board: new LeaderboardService(prisma, ledger, levels, clock) };
}

describe('LeaderboardService query count', () => {
  it('does not grow with the number of users', async () => {
    const small = setup(3);
    const large = setup(60);
    await small.board.get({ workspaceId: 'w', viewer: { role: 'PM' }, window: 'weekly', limit: 100 });
    await large.board.get({ workspaceId: 'w', viewer: { role: 'PM' }, window: 'weekly', limit: 100 });
    expect(large.calls).toEqual(small.calls);
    expect(large.calls.levelsActive).toBe(1);
    expect(large.calls.levelFor).toBe(0);
  });

  it('still names the right level for each person', async () => {
    const { board } = setup(5);
    const page = await board.get({ workspaceId: 'w', viewer: { role: 'PM' }, window: 'all', limit: 100 });
    const byId = new Map(page.rows.map((r) => [r.name, r as { level?: string | null }]));
    expect(byId.get('Person 1')?.level).toBe('Rookie');
    expect(byId.get('Person 4')?.level).toBe('Builder');
  });
});
