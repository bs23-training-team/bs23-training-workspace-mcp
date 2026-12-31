import { describe, expect, it, vi } from 'vitest';
import type { GrowthTriggersService, RewardService } from '../../../../../src/modules/growth-core/index.js';
import type { Tx } from '../../../../../src/modules/sprint/ports/db.js';
import { GrowthSprintTrigger, GrowthXpLedger } from '../../../../../src/modules/sprint/ports/growth-ports.js';

/** The sprint module's ports, implemented with growth-core's reward core and triggers. */

describe('GrowthXpLedger', () => {
  it('reports the submission to growth-core on the submission transaction, without an amount or a day', async () => {
    const recordSprint = vi.fn().mockResolvedValue({ created: true, eventId: 'evt-1' });
    const tx = { marker: 'the submission transaction' } as unknown as Tx;
    const submittedAt = new Date('2026-12-02T03:30:00.000Z');

    await new GrowthXpLedger({ recordSprint } as unknown as RewardService).awardOnTimeSprint(tx, {
      workspaceId: 'w1',
      userId: 'BS23001',
      submittedAt,
      day: '2026-12-02',
      amount: 20,
      submissionId: 'sub-1',
    });

    expect(recordSprint).toHaveBeenCalledTimes(1);
    // Growth-core decides the amount, the day and "on time" itself: only the fact is sent.
    expect(recordSprint).toHaveBeenCalledWith({ workspaceId: 'w1', userId: 'BS23001', submittedAt }, tx);
  });

  it('lets a failure of growth-core reach the caller, so the submission transaction rolls back', async () => {
    const recordSprint = vi.fn().mockRejectedValue(new Error('ledger down'));

    await expect(
      new GrowthXpLedger({ recordSprint } as unknown as RewardService).awardOnTimeSprint({} as Tx, {
        workspaceId: 'w1',
        userId: 'BS23001',
        submittedAt: new Date(),
        day: '2026-12-02',
        amount: 20,
        submissionId: 'sub-1',
      }),
    ).rejects.toThrow('ledger down');
  });
});

describe('GrowthSprintTrigger', () => {
  it('asks growth-core to re-check the streak and the badges of the user', async () => {
    const afterSprint = vi.fn().mockResolvedValue(undefined);

    await new GrowthSprintTrigger({ afterSprint } as unknown as GrowthTriggersService).afterSprint('w1', 'BS23001');

    expect(afterSprint).toHaveBeenCalledWith('w1', 'BS23001');
  });
});
