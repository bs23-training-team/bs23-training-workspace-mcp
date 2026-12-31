/**
 * What the sprint module tells growth-core once a sprint is saved.
 *
 * Growth-core derives a user's streak and automatic badges from the sprint rows, so it has
 * to re-check them after a submission. It can only read the rows once the submission's
 * transaction has committed, so this is called AFTER the transaction, never inside it.
 *
 * The call never throws: the submission already happened, and growth-core's nightly run catches
 * up a re-check that failed.
 */
export interface GrowthTriggerPort {
  /** A sprint was saved (on time or late): refresh the user's streak and check their badges. */
  afterSprint(workspaceId: string, userId: string): Promise<void>;
}

/** Nest injection token for the GrowthTriggerPort provider. */
export const GROWTH_TRIGGER = Symbol('GROWTH_TRIGGER');
