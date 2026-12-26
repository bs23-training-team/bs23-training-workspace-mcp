import { Injectable } from '@nestjs/common';
import { GrowthTriggersService, RewardService } from '../../growth-core/index.js';
import type { Tx } from './db.js';
import type { GrowthTriggerPort } from './growth-trigger.port.js';
import type { XpAwardInput, XpLedgerPort } from './xp-ledger.port.js';

/**
 * The sprint module's ports, implemented with growth-core (E09).
 *
 * Growth-core's public surface is the only thing imported here (architecture.md section 3.3,
 * rule 5): this module never writes `XpEvent` itself.
 */

/**
 * The on-time sprint XP.
 *
 * The sprint module only reports the fact: this user submitted at this moment. Growth-core
 * decides whether it is on time, the amount, the day and the key, and creates one AWARDED event
 * at once (a PM can still reverse it). The call runs on the submission's own transaction, so a rolled-back
 * submission leaves no XP behind, and a second call for the same day creates nothing.
 */
@Injectable()
export class GrowthXpLedger implements XpLedgerPort {
  constructor(private readonly reward: RewardService) {}

  async awardOnTimeSprint(tx: Tx, input: XpAwardInput): Promise<void> {
    await this.reward.recordSprint(
      { workspaceId: input.workspaceId, userId: input.userId, submittedAt: input.submittedAt },
      tx,
    );
  }
}

/** Tells growth-core a sprint was saved, so the streak and the automatic badges are re-checked. */
@Injectable()
export class GrowthSprintTrigger implements GrowthTriggerPort {
  constructor(private readonly triggers: GrowthTriggersService) {}

  afterSprint(workspaceId: string, userId: string): Promise<void> {
    return this.triggers.afterSprint(workspaceId, userId);
  }
}
