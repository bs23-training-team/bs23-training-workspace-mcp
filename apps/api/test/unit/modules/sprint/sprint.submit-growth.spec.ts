import { describe, expect, it, vi } from 'vitest';
import type { SprintActor } from '../../../../src/modules/sprint/http/actor.js';
import type { GrowthTriggerPort } from '../../../../src/modules/sprint/ports/growth-trigger.port.js';
import type { XpLedgerPort } from '../../../../src/modules/sprint/ports/xp-ledger.port.js';
import type { SprintRepository } from '../../../../src/modules/sprint/sprint.repository.js';
import { SprintService } from '../../../../src/modules/sprint/sprint.service.js';

/**
 * What a sprint submission tells growth-core: the XP of an on-time sprint, inside the
 * submission's transaction, and the streak and badge re-check after it has committed.
 */

const actor = { role: 'USER', userId: 'BS23001', workspaceId: 'w1' } as unknown as SprintActor;

/** 2026-12-02 (Wednesday) 09:30 in Dhaka, before a 10:00 cutoff, and 10:30, after it. */
const BEFORE_CUTOFF = new Date('2026-12-02T03:30:00.000Z');
const AFTER_CUTOFF = new Date('2026-12-02T04:30:00.000Z');

function build(now: Date, options: { duplicate?: boolean; ledgerFails?: boolean } = {}) {
  const calls: string[] = [];
  const tx = { marker: 'tx' };

  const repository = {
    findUser: vi.fn().mockResolvedValue({ userId: 'BS23001', name: 'A', resource: 'TRAINEE', archivedAt: null }),
    findXpRule: vi.fn().mockResolvedValue({ sprintCutoff: '10:00', onTimeSprint: 20 }),
    transaction: vi.fn(async (work: (handle: unknown) => Promise<unknown>) => {
      calls.push('transaction:start');
      const result = await work(tx);
      calls.push('transaction:commit');
      return result;
    }),
    createSubmissionTx: vi.fn(async (_tx: unknown, data: { date: Date; submittedAt: Date; onTime: boolean }) => {
      if (options.duplicate) {
        throw Object.assign(new Error('unique'), { code: 'P2002' });
      }
      return { id: 'sub-1', date: data.date, submittedAt: data.submittedAt, onTime: data.onTime };
    }),
  } as unknown as SprintRepository;

  // The two mocks are kept as plain variables, so a test can read their calls without reaching for a method of the port.
  const awardOnTimeSprint = vi.fn(async () => {
    calls.push('xp');
    if (options.ledgerFails) {
      throw new Error('ledger down');
    }
  });
  const afterSprint = vi.fn(async () => {
    calls.push('afterSprint');
  });
  const xpLedger: XpLedgerPort = { awardOnTimeSprint };
  const growth: GrowthTriggerPort = { afterSprint };

  const service = new SprintService(
    repository,
    { now: () => now },
    {} as never,
    xpLedger,
    growth,
  );
  return { service, awardOnTimeSprint, afterSprint, tx, calls };
}

describe('SprintService.submitSprint and growth-core', () => {
  it('reports an on-time sprint inside the transaction and re-checks growth after it commits', async () => {
    const { service, awardOnTimeSprint, afterSprint, tx, calls } = build(BEFORE_CUTOFF);

    const result = await service.submitSprint(actor);

    expect(result.onTime).toBe(true);
    expect(awardOnTimeSprint).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ workspaceId: 'w1', userId: 'BS23001', submittedAt: BEFORE_CUTOFF, submissionId: 'sub-1' }),
    );
    expect(afterSprint).toHaveBeenCalledWith('w1', 'BS23001');
    // The XP is written on the submission's transaction; the re-check waits for the commit.
    expect(calls).toEqual(['transaction:start', 'xp', 'transaction:commit', 'afterSprint']);
  });

  it('gives a late sprint no XP but still re-checks the streak, because a late day counts for it', async () => {
    const { service, awardOnTimeSprint, afterSprint, calls } = build(AFTER_CUTOFF);

    const result = await service.submitSprint(actor);

    expect(result.onTime).toBe(false);
    expect(awardOnTimeSprint).not.toHaveBeenCalled();
    expect(afterSprint).toHaveBeenCalledWith('w1', 'BS23001');
    expect(calls).toEqual(['transaction:start', 'transaction:commit', 'afterSprint']);
  });

  it('does not re-check growth when the submission is refused as a second one', async () => {
    const { service, afterSprint } = build(BEFORE_CUTOFF, { duplicate: true });

    await expect(service.submitSprint(actor)).rejects.toMatchObject({ code: 'ALREADY_SUBMITTED' });

    expect(afterSprint).not.toHaveBeenCalled();
  });

  it('does not re-check growth when the XP could not be recorded and the submission rolled back', async () => {
    const { service, afterSprint } = build(BEFORE_CUTOFF, { ledgerFails: true });

    await expect(service.submitSprint(actor)).rejects.toThrow('ledger down');

    expect(afterSprint).not.toHaveBeenCalled();
  });
});
