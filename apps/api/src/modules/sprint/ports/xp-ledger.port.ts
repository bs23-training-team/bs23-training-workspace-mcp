import type { Tx } from './db.js';

/**
 * The XP a sprint earns.
 *
 * `XpEvent` belongs to E09 (the growth-core module), so this module does not write it
 * (architecture.md section 3.3, rule 5). Instead the on-time sprint event is handed over
 * through this port, inside the same transaction as the submission, so a rolled-back
 * submission awards no XP.
 *
 * The provider in `sprint.module.ts` is `GrowthXpLedger` (`growth-ports.ts`), which reports the
 * submission to growth-core's reward core.
 */
export interface XpAwardInput {
  workspaceId: string;
  /** The user who submitted on time. */
  userId: string;
  /** The moment the submission was received. Growth-core decides the day and "on time" from it. */
  submittedAt: Date;
  /** The sprint day, 'YYYY-MM-DD'. Not used by growth-core, which works the day out itself. */
  day: string;
  /** The XP amount, from `XpRule.onTimeSprint`. Not used by growth-core, which reads the rule itself. */
  amount: number;
  /** The submission the award belongs to. */
  submissionId: string;
}

export interface XpLedgerPort {
  /** Awards XP for an on-time sprint submission. Called inside the submission's transaction. */
  awardOnTimeSprint(tx: Tx, input: XpAwardInput): Promise<void>;
}

/** Nest injection token for the XpLedgerPort provider. */
export const XP_LEDGER = Symbol('XP_LEDGER');
