import type { AiTask } from '../../generated/prisma/client.js';
import type { AiTaskKind } from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';

export type AiTaskTx = Prisma.TransactionClient;
export type AiTaskRecord = AiTask;

/** Who is acting. `pmId` and `tokenId` are set when a Claude agent acts through the MCP server. */
export type AiTaskActor = { workspaceId: string; pmId?: string; tokenId?: string };

/** A task that did not succeed, with a short machine code. `message` is safe to show to the agent. */
export type AiTaskFailure = { ok: false; code: string; message: string; taskFailed?: boolean };
export type AiTaskSuccess<T> = { ok: true; value: T };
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
  getContext(task: AiTaskRecord, tx: AiTaskTx): Promise<unknown>;
  /** Validates and stores the agent's result. Throws AiTaskRejection when the result is not acceptable. */
  save(task: AiTaskRecord, result: unknown, tx: AiTaskTx): Promise<unknown>;
  /**
   * Optional. Runs after `save` has committed, outside the transaction (for slow or external work). A failure is logged and never
   * reaches the agent: the save already succeeded, so the handler must be able to finish this work later on its own.
   */
  afterCommit?(task: AiTaskRecord, output: unknown): Promise<void>;
}
