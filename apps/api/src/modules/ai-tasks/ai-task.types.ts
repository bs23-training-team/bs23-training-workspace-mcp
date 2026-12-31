import type { AiTask } from '../../generated/prisma/client.js';
import type { AiTaskKind } from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';

export type AiTaskTx = Prisma.TransactionClient;
export type AiTaskRecord = AiTask;

/** Who is acting. `pmId` and `tokenId` are set when a Claude agent acts through the MCP server. */
export type AiTaskActor = { workspaceId: string; pmId?: string; tokenId?: string };

/** A task that did not succeed, with a short machine code. `message` is safe to show to the agent. */
export type AiTaskFailure = { ok: false; code: string; message: string; taskFailed?: boolean };
type AiTaskSuccess<T> = { ok: true; value: T };
export type AiTaskOutcome<T> = AiTaskSuccess<T> | AiTaskFailure;

/**
 * Thrown by a handler's `save` when the agent's result is not acceptable (wrong shape, wrong numbers, target not ready).
 * The service rolls the save back, counts an attempt and keeps the task CLAIMED so the agent can fix it.
 * `fatal` fails the task straight away (for example the target no longer exists).
 * The message goes back to the agent and into `AiTask.lastError`: never put question text or personal data in it.
 */
export class AiTaskRejection extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly fatal = false,
  ) {
    super(message);
    this.name = 'AiTaskRejection';
  }
}

/**
 * What a handler's `onCancel` did in the cancel transaction: extra event detail, and other open tasks of the same work to cancel too.
 * `discarded` means the handler threw the work away (its draft): the cancelled task and the `alsoCancel` ones are then deleted with
 * their events, in the same transaction, and no CANCELLED event is written for them. Without it the tasks stay CANCELLED, with Retry.
 */
export type AiTaskCancelEffect = { detail?: Prisma.InputJsonObject; alsoCancel?: string[]; discarded?: boolean };

/** What the agent asked for besides the result: a task written in batches names the batch (1-based). */
export type AiTaskRequestOptions = { batch?: number };

/** What `stage` returns when a result is kept for later and the task is not complete yet. */
export type AiTaskStaged = { output: unknown };

/**
 * One handler per `AiTaskKind` (the next PR adds QUESTION_SET). The service is generic and holds no feature logic.
 * `getContext` and `save` run inside the caller's transaction.
 */
export interface AiTaskHandler {
  readonly kind: AiTaskKind;
  /** One line for the task list. Must not contain personal data. */
  summary(task: AiTaskRecord): string | Promise<string>;
  /**
   * Optional. The label PMs see on the AI tasks page and in the failure notice. It may name the person the task is about.
   * It is for the PM web page only: it must never reach summary(), getContext() or any MCP tool.
   */
  pmLabel?(task: AiTaskRecord, tx: AiTaskTx): Promise<string>;
  /**
   * Optional. `pmLabel` for many tasks of this kind at once, with one query for all of them (the PM list has up to 50 tasks).
   * Returns the label by task id. A handler that has it is used by the list; `pmLabel` still serves a single task.
   */
  pmLabels?(tasks: AiTaskRecord[], tx: AiTaskTx): Promise<Map<string, string>>;
  /** What the agent needs to do the work. */
  getContext(task: AiTaskRecord, tx: AiTaskTx, options?: AiTaskRequestOptions): Promise<unknown>;
  /**
   * Optional, for a result that arrives in parts. Runs before `save`, inside the same transaction, on a live claim. It validates the part and keeps
   * it (nothing of the real feature is written). It returns `{ output }` while parts are missing: the task then stays CLAIMED, its lease is
   * renewed and its rejected-save counter goes back to 0. It returns nothing when the result is complete: `save` then runs as usual.
   * Throws AiTaskRejection when the part is not acceptable.
   */
  stage?(task: AiTaskRecord, result: unknown, tx: AiTaskTx, options?: AiTaskRequestOptions): Promise<AiTaskStaged | undefined>;
  /** Validates and stores the agent's result. Throws AiTaskRejection when the result is not acceptable. */
  save(task: AiTaskRecord, result: unknown, tx: AiTaskTx, options?: AiTaskRequestOptions): Promise<unknown>;
  /** Optional. Runs inside the transaction that FAILS the task, so the handler can delete what it kept for it. */
  onFail?(task: AiTaskRecord, tx: AiTaskTx): Promise<void>;
  /**
   * Optional. Runs after `save` has committed, outside the transaction (for slow or external work). A failure is logged and never
   * reaches the agent: the save already succeeded, so the handler must be able to finish this work later on its own.
   */
  afterCommit?(task: AiTaskRecord, output: unknown): Promise<void>;
  /**
   * Optional. Runs inside the cancel transaction, once the task is CANCELLED. The handler may change its own feature's rows and says
   * which other open tasks to cancel and what to record on the CANCELLED events. The queue deletes AiTask and AiTaskEvent rows only
   * when the handler reports `discarded`.
   */
  onCancel?(task: AiTaskRecord, tx: AiTaskTx): Promise<AiTaskCancelEffect | void>;
}
