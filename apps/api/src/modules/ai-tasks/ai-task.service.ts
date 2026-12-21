import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { AiTaskKind } from '../../generated/prisma/enums.js';
import type { AiTaskEventAction, AiTaskStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AiTaskHandlerRegistry } from './ai-task-handler.registry.js';
import {
  AiTaskRejection,
  type AiTaskActor,
  type AiTaskFailure,
  type AiTaskOutcome,
  type AiTaskRecord,
  type AiTaskRequestOptions,
  type AiTaskTx,
} from './ai-task.types.js';

/** A claim older than this is abandoned: another PM's agent may claim the task again. */
export const AI_TASK_LEASE_MS = 30 * 60_000;
/** A QUEUED task that nobody claimed for this long means the PM's Claude agent is probably not running. */
export const AGENT_WAIT_MS = 10 * 60_000;

/**
 * Whether a task has had no sign of an agent for AGENT_WAIT_MS: it is QUEUED and nobody claimed it, or it is CLAIMED and nothing happened
 * since (a dead agent keeps its claim until the 30-minute lease ends). `updatedAt` changes on a claim, a reclaim and a rejected save.
 */
export function isAgentSilent(task: { status: string; updatedAt: Date }, now = Date.now()): boolean {
  return (task.status === 'QUEUED' || task.status === 'CLAIMED') && task.updatedAt.getTime() < now - AGENT_WAIT_MS;
}
/** `attempts` counts rejected saves only (a claim or a reclaim does not count). The task is FAILED on the rejection that brings it to this number. */
export const AI_TASK_MAX_ATTEMPTS = 3;
export const AI_TASK_LAST_ERROR_MAX = 500;

const MESSAGES: Record<string, string> = {
  not_found: 'Task not found.',
  already_claimed: 'Another agent already claimed this task.',
  not_claimable: 'This task cannot be claimed (it is done, failed or cancelled).',
  not_claimed_by_you: 'You do not hold a live claim on this task. Claim it first (a claim lasts 30 minutes).',
  already_completed: 'This task is already completed.',
  unsupported_kind: 'No handler is available for this kind of task.',
  active_task_exists: 'The target already has an open task.',
  not_cancellable: 'Only a queued or claimed task can be cancelled.',
  not_requeueable: 'Only a failed or cancelled task can be put back in the queue.',
};

export const fail = (code: string, message = MESSAGES[code] ?? code, taskFailed?: boolean): AiTaskFailure => ({
  ok: false,
  code,
  message,
  ...(taskFailed === undefined ? {} : { taskFailed }),
});
const ok = <T>(value: T): AiTaskOutcome<T> => ({ ok: true, value });

/** Thrown inside a transaction to roll it back and answer with a failure. */
class Abort extends Error {
  constructor(readonly failure: AiTaskFailure) {
    super(failure.code);
  }
}

export type AiTaskFilters = {
  /** QUEUED also lists CLAIMED tasks whose lease ran out, because those can be claimed again. */
  status?: AiTaskStatus;
  kind?: AiTaskKind;
  limit?: number;
};

export type AiTaskListItem = { task: AiTaskRecord; claimedByMe: boolean; summary: string };

/** What the agent holds on a claimed task: when the claim ends. */
export const leaseExpiresAt = (task: Pick<AiTaskRecord, 'claimedAt'>) =>
  task.claimedAt ? new Date(task.claimedAt.getTime() + AI_TASK_LEASE_MS) : null;

const scope = (actor: AiTaskActor, id: string) => ({ id, workspaceId: actor.workspaceId });
const leaseCutoff = (now: Date) => new Date(now.getTime() - AI_TASK_LEASE_MS);
const truncate = (text: string) => text.slice(0, AI_TASK_LAST_ERROR_MAX);

/**
 * The generic AI task queue. It knows states, claims, attempts and the audit trail, and nothing about any feature:
 * the work itself is done by an `AiTaskHandler` registered for the task's kind.
 * Every state change writes an AiTaskEvent in the same transaction. Every query carries the workspaceId.
 */
@Injectable()
export class AiTaskService {
  private readonly logger = new Logger(AiTaskService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly handlers: AiTaskHandlerRegistry,
    private readonly notifications: NotificationsService,
  ) {}

  private run<T>(tx: AiTaskTx | undefined, work: (client: AiTaskTx) => Promise<T>): Promise<T> {
    return tx ? work(tx) : this.prisma.$transaction(work, { maxWait: 10_000, timeout: 30_000 });
  }

  private event(
    tx: AiTaskTx,
    task: Pick<AiTaskRecord, 'id' | 'workspaceId'>,
    actor: AiTaskActor,
    action: AiTaskEventAction,
    detail?: Prisma.InputJsonObject,
  ) {
    return tx.aiTaskEvent.create({
      data: {
        workspaceId: task.workspaceId,
        taskId: task.id,
        pmId: actor.pmId ?? null,
        tokenId: actor.tokenId ?? null,
        action,
        detail: detail ?? Prisma.DbNull,
      },
    });
  }

  /**
   * Makes sure the target has an open task. Idempotent: when one is already QUEUED or CLAIMED it is returned and nothing is written.
   * Pass the caller's `tx` to create the task in the same transaction as the change that needs it. A per-target advisory lock
   * serialises two callers (a failed INSERT would abort a shared transaction, so the unique index is the safety net, not the plan).
   * Pass `pmId` when a PM's own action queued the task: the CREATED event records it. Leave it out when the system did.
   */
  async enqueue(
    workspaceId: string,
    kind: AiTaskKind,
    targetId: string,
    tx?: AiTaskTx,
    pmId?: string,
  ): Promise<{ task: AiTaskRecord; created: boolean }> {
    const actor: AiTaskActor = { workspaceId, ...(pmId !== undefined ? { pmId } : {}) };
    const work = (client: AiTaskTx) =>
      this.enqueueIn(client, actor, kind, targetId);
    try {
      return await this.run(tx, work);
    } catch (error) {
      // Only reachable without a caller transaction: two processes raced past the lock. The winner's task is the answer.
      if (!tx && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const task = await this.prisma.aiTask.findFirst({
          where: { workspaceId, kind, targetId, status: { in: ['QUEUED', 'CLAIMED'] } },
        });
        if (task) return { task, created: false };
      }
      throw error;
    }
  }

  private async enqueueIn(tx: AiTaskTx, actor: AiTaskActor, kind: AiTaskKind, targetId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-task:${actor.workspaceId}:${kind}:${targetId}`}))`;
    const existing = await tx.aiTask.findFirst({
      where: { workspaceId: actor.workspaceId, kind, targetId, status: { in: ['QUEUED', 'CLAIMED'] } },
    });
    if (existing) return { task: existing, created: false };
    const task = await tx.aiTask.create({ data: { workspaceId: actor.workspaceId, kind, targetId } });
    await this.event(tx, task, actor, 'CREATED');
    return { task, created: true };
  }

  /** Whether a handler is registered for this kind. */
  supports(kind: AiTaskRecord['kind']): boolean {
    return this.handlers.get(kind) !== undefined;
  }

  /** The kinds of the AiTaskKind enum that have a handler, in enum order: the kinds an agent can list, claim and work. */
  supportedKinds(): AiTaskKind[] {
    return Object.values(AiTaskKind).filter((kind) => this.supports(kind));
  }

  async list(actor: AiTaskActor, filters: AiTaskFilters = {}): Promise<AiTaskListItem[]> {
    const status = filters.status ?? 'QUEUED';
    const limit = Math.min(Math.max(Math.trunc(filters.limit ?? 20), 1), 50);
    const cutoff = leaseCutoff(new Date());
    const rows = await this.prisma.aiTask.findMany({
      where: {
        workspaceId: actor.workspaceId,
        ...(status === 'QUEUED'
          ? // A kind with no handler (a removed feature) can never be worked, so it is not offered, also when asked for by name.
            { kind: filters.kind ? (this.handlers.get(filters.kind) ? filters.kind : { in: [] }) : { in: this.handlers.kinds() } }
          : filters.kind
            ? { kind: filters.kind }
            : {}),
        ...(status === 'QUEUED'
          ? { OR: [{ status: 'QUEUED' as const }, { status: 'CLAIMED' as const, claimedAt: { lt: cutoff } }] }
          : { status }),
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    return Promise.all(
      rows.map(async (task) => ({
        task,
        claimedByMe: actor.pmId !== undefined && task.claimedByPmId === actor.pmId,
        summary: (await this.handlers.get(task.kind)?.summary(task)) ?? task.kind,
      })),
    );
  }

  /** One conditional UPDATE decides the winner: QUEUED, or CLAIMED with a lease that ran out. */
  async claim(actor: AiTaskActor, taskId: string): Promise<AiTaskOutcome<AiTaskRecord>> {
    const pmId = actor.pmId;
    if (!pmId) return fail('not_found');
    return this.run(undefined, async (tx) => {
      const before = await tx.aiTask.findFirst({ where: scope(actor, taskId) });
      if (!before) return fail('not_found');
      if (!this.handlers.get(before.kind)) return fail('unsupported_kind');
      const now = new Date();
      const { count } = await tx.aiTask.updateMany({
        where: {
          ...scope(actor, taskId),
          OR: [{ status: 'QUEUED' }, { status: 'CLAIMED', claimedAt: { lt: leaseCutoff(now) } }],
        },
        data: { status: 'CLAIMED', claimedByPmId: pmId, claimedAt: now },
      });
      if (count === 0) {
        const current = await tx.aiTask.findFirst({ where: scope(actor, taskId) });
        return current?.status === 'CLAIMED' ? fail('already_claimed') : fail('not_claimable');
      }
      const task = await tx.aiTask.findFirstOrThrow({ where: scope(actor, taskId) });
      await this.event(tx, task, actor, before.status === 'CLAIMED' ? 'RECLAIMED' : 'CLAIMED', {
        attempts: task.attempts,
      });
      return ok(task);
    });
  }

  /** The task, if this PM holds a live claim on it. */
  private async ownClaim(tx: AiTaskTx, actor: AiTaskActor, taskId: string): Promise<AiTaskOutcome<AiTaskRecord>> {
    const task = await tx.aiTask.findFirst({ where: scope(actor, taskId) });
    if (!task) return fail('not_found');
    if (task.status === 'DONE') return fail('already_completed');
    const live =
      task.status === 'CLAIMED' &&
      actor.pmId !== undefined &&
      task.claimedByPmId === actor.pmId &&
      task.claimedAt !== null &&
      task.claimedAt >= leaseCutoff(new Date());
    return live ? ok(task) : fail('not_claimed_by_you');
  }

  /**
   * What the agent needs to do the work. Needs a live claim by this PM; writes CONTEXT_READ.
   * A handler that finds the target gone throws a fatal AiTaskRejection: the task is FAILED at once and the agent is told why.
   */
  async readContext(
    actor: AiTaskActor,
    taskId: string,
    options?: AiTaskRequestOptions,
  ): Promise<AiTaskOutcome<{ task: AiTaskRecord; context: unknown }>> {
    const refused: { rejection?: AiTaskRejection } = {};
    const outcome = await this.run(undefined, async (tx) => {
      const claimed = await this.ownClaim(tx, actor, taskId);
      if (!claimed.ok) return claimed;
      const handler = this.handlers.get(claimed.value.kind);
      if (!handler) return fail('unsupported_kind');
      try {
        const context = await handler.getContext(claimed.value, tx, options);
        await this.event(tx, claimed.value, actor, 'CONTEXT_READ');
        return ok({ task: claimed.value, context });
      } catch (error) {
        if (error instanceof AiTaskRejection) {
          refused.rejection = error;
          return fail(error.code, error.message);
        }
        throw error;
      }
    });
    const { rejection } = refused;
    if (rejection?.fatal && !outcome.ok) {
      const rejected = await this.reject(actor, taskId, rejection.code, rejection.message, true);
      return fail(rejection.code, rejection.message, rejected.ok ? rejected.value.failed : undefined);
    }
    return outcome;
  }

  /** CLAIMED by this PM with a live lease -> DONE. Run it inside the transaction that saves the result. */
  async complete(actor: AiTaskActor, taskId: string, tx?: AiTaskTx): Promise<AiTaskOutcome<AiTaskRecord>> {
    return this.run(tx, async (client) => {
      const now = new Date();
      const { count } = await client.aiTask.updateMany({
        where: {
          ...scope(actor, taskId),
          status: 'CLAIMED',
          claimedByPmId: actor.pmId ?? '',
          claimedAt: { gte: leaseCutoff(now) },
        },
        data: { status: 'DONE', completedAt: now, lastError: null },
      });
      if (count === 0) {
        const claimed = await this.ownClaim(client, actor, taskId);
        return claimed.ok ? fail('not_claimed_by_you') : claimed;
      }
      const task = await client.aiTask.findFirstOrThrow({ where: scope(actor, taskId) });
      await this.event(client, task, actor, 'SAVED', { attempts: task.attempts });
      return ok(task);
    });
  }

  /**
   * The agent's result was not acceptable. Counts an attempt, stores the message (500 characters at most) and keeps the task CLAIMED,
   * or FAILS it when attempts reach the limit (or at once with `fatal`).
   */
  async reject(
    actor: AiTaskActor,
    taskId: string,
    code: string,
    message: string,
    fatal = false,
  ): Promise<AiTaskOutcome<{ task: AiTaskRecord; failed: boolean }>> {
    return this.run(undefined, async (tx) => {
      const [bumped] = await tx.aiTask.updateManyAndReturn({
        where: {
          ...scope(actor, taskId),
          status: 'CLAIMED',
          ...(actor.pmId ? { claimedByPmId: actor.pmId } : {}),
        },
        data: { attempts: { increment: 1 }, lastError: truncate(`${code}: ${message}`) },
      });
      if (!bumped) return fail('not_claimed_by_you');
      const failed = fatal || bumped.attempts >= AI_TASK_MAX_ATTEMPTS;
      const task = failed
        ? await tx.aiTask.update({ where: { id: bumped.id }, data: { status: 'FAILED' } })
        : bumped;
      await this.event(tx, task, actor, failed ? 'FAILED' : 'REJECTED', { code, attempts: task.attempts });
      if (failed) {
        await this.handlers.get(task.kind)?.onFail?.(task, tx);
        await this.tellPmsFailed(tx, task);
      }
      return ok({ task, failed });
    });
  }

  /**
   * Every PM of the workspace gets a bell notice when a task FAILS, in the same transaction as the state change.
   * The label may name a trainee: it goes to PMs only, never to an agent. The existing "Assessment" category is used (no new category).
   */
  private async tellPmsFailed(tx: AiTaskTx, task: AiTaskRecord) {
    const label = await this.labelFor(task, tx);
    await this.notifications.notifyAllPms(tx, {
      workspaceId: task.workspaceId,
      category: 'Assessment',
      title: 'AI task failed',
      message: `An AI task failed: ${label}. Open AI tasks to retry it.`,
      link: '/pm/ai-tasks',
    });
  }

  /**
   * The PM-facing labels of many tasks: one `pmLabels` call per kind (one query per target type), whatever the number of tasks.
   * A kind whose handler has no `pmLabels` falls back to `labelFor` per task; a kind with no handler gets the kind name.
   */
  async labelsFor(tasks: AiTaskRecord[], tx: AiTaskTx): Promise<Map<string, string>> {
    const labels = new Map<string, string>();
    const byKind = new Map<AiTaskKind, AiTaskRecord[]>();
    for (const task of tasks) byKind.set(task.kind, [...(byKind.get(task.kind) ?? []), task]);
    for (const [kind, group] of byKind) {
      const handler = this.handlers.get(kind);
      if (handler?.pmLabels) {
        for (const [id, label] of await handler.pmLabels(group, tx)) labels.set(id, label);
      } else {
        for (const task of group) labels.set(task.id, await this.labelFor(task, tx));
      }
    }
    return labels;
  }

  /** The PM-facing label of a task: the handler's `pmLabel` when it has one, else its summary. For PM pages only. */
  async labelFor(task: AiTaskRecord, tx: AiTaskTx): Promise<string> {
    const handler = this.handlers.get(task.kind);
    if (!handler) return task.kind;
    return handler.pmLabel ? handler.pmLabel(task, tx) : handler.summary(task);
  }

  /**
   * Saves the agent's result through the kind's handler, in one transaction together with `complete`.
   * A rejected result rolls the handler's writes back, then counts the attempt in a second transaction.
   */
  async saveResult(
    actor: AiTaskActor,
    taskId: string,
    result: unknown,
    options?: AiTaskRequestOptions,
  ): Promise<AiTaskOutcome<{ task: AiTaskRecord; output: unknown }>> {
    const task = await this.prisma.aiTask.findFirst({ where: scope(actor, taskId) });
    if (!task) return fail('not_found');
    if (task.status === 'DONE') return fail('already_completed');
    const handler = this.handlers.get(task.kind);
    if (!handler) return fail('unsupported_kind');
    try {
      const saved = await this.run(undefined, async (tx) => {
        if (handler.stage) {
          const claimed = await this.ownClaim(tx, actor, taskId);
          if (!claimed.ok) throw new Abort(claimed);
          const staged = await handler.stage(claimed.value, result, tx, options);
          if (staged) {
            // A part was accepted: the claim is renewed and the count of rejected saves starts again (three in a row fail the task).
            const renewed = await tx.aiTask.update({ where: { id: claimed.value.id }, data: { claimedAt: new Date(), attempts: 0 } });
            await this.event(tx, renewed, actor, 'SAVED', { staged: true });
            return ok({ task: renewed, output: staged.output });
          }
        }
        const done = await this.complete(actor, taskId, tx);
        if (!done.ok) throw new Abort(done);
        const output = await handler.save(done.value, result, tx, options);
        return ok({ task: done.value, output });
      });
      if (saved.ok && handler.afterCommit) {
        try {
          await handler.afterCommit(saved.value.task, saved.value.output);
        } catch (error) {
          this.logger.error(`afterCommit of ${task.kind} failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return saved;
    } catch (error) {
      if (error instanceof Abort) return error.failure;
      if (error instanceof AiTaskRejection) {
        const rejected = await this.reject(actor, taskId, error.code, error.message, error.fatal);
        return rejected.ok ? fail(error.code, error.message, rejected.value.failed) : rejected;
      }
      throw error;
    }
  }

  /** QUEUED or CLAIMED -> CANCELLED. */
  async cancel(actor: AiTaskActor, taskId: string): Promise<AiTaskOutcome<AiTaskRecord>> {
    return this.run(undefined, async (tx) => {
      const { count } = await tx.aiTask.updateMany({
        where: { ...scope(actor, taskId), status: { in: ['QUEUED', 'CLAIMED'] } },
        data: { status: 'CANCELLED' },
      });
      const task = await tx.aiTask.findFirst({ where: scope(actor, taskId) });
      if (!task) return fail('not_found');
      if (count === 0) return fail('not_cancellable');
      const effect = await this.handlers.get(task.kind)?.onCancel?.(task, tx);
      const others = effect?.alsoCancel ?? [];
      const open = others.length
        ? await tx.aiTask.findMany({
            where: { workspaceId: actor.workspaceId, id: { in: others }, status: { in: ['QUEUED', 'CLAIMED'] } },
          })
        : [];
      if (effect?.discarded) {
        // The work was thrown away: nothing is left to retry, so the tasks go with their events (events first: the foreign key restricts).
        const ids = [task.id, ...open.map((row) => row.id)];
        await tx.aiTaskEvent.deleteMany({ where: { workspaceId: actor.workspaceId, taskId: { in: ids } } });
        await tx.aiTask.deleteMany({ where: { workspaceId: actor.workspaceId, id: { in: ids } } });
        return ok(task);
      }
      await this.event(tx, task, actor, 'CANCELLED', effect?.detail);
      if (open.length > 0) {
        await tx.aiTask.updateMany({ where: { id: { in: open.map((row) => row.id) }, status: { in: ['QUEUED', 'CLAIMED'] } }, data: { status: 'CANCELLED' } });
        for (const row of open) await this.event(tx, row, actor, 'CANCELLED', effect?.detail);
      }
      return ok(task);
    });
  }

  /** FAILED or CANCELLED -> QUEUED with attempts 0. Refused when the target already has another open task. */
  async requeue(actor: AiTaskActor, taskId: string): Promise<AiTaskOutcome<AiTaskRecord>> {
    try {
      return await this.run(undefined, async (tx) => {
        const current = await tx.aiTask.findFirst({ where: scope(actor, taskId) });
        if (!current) return fail('not_found');
        if (!this.handlers.get(current.kind)) return fail('unsupported_kind');
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-task:${current.workspaceId}:${current.kind}:${current.targetId}`}))`;
        const { count } = await tx.aiTask.updateMany({
          where: { ...scope(actor, taskId), status: { in: ['FAILED', 'CANCELLED'] } },
          data: {
            status: 'QUEUED',
            attempts: 0,
            lastError: null,
            claimedByPmId: null,
            claimedAt: null,
            completedAt: null,
          },
        });
        if (count === 0) return fail('not_requeueable');
        const task = await tx.aiTask.findFirstOrThrow({ where: scope(actor, taskId) });
        await this.event(tx, task, actor, 'REQUEUED');
        return ok(task);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return fail('active_task_exists');
      }
      throw error;
    }
  }
}
