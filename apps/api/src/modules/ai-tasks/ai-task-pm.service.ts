import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AiTaskStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { AGENT_WAIT_MS, AI_TASK_LEASE_MS, AiTaskService } from './ai-task.service.js';
import type { AiTaskFailure, AiTaskRecord } from './ai-task.types.js';

const STATUSES: readonly AiTaskStatus[] = ['QUEUED', 'CLAIMED', 'DONE', 'FAILED', 'CANCELLED'];
const LIST_MAX = 50;
/** The Open tab (and the default list): what needs a PM first, then what is waiting, then what is running. */
const OPEN_ORDER: readonly AiTaskStatus[] = ['FAILED', 'QUEUED', 'CLAIMED'];
/** The Finished tab: what is over, newest first. */
const FINISHED: readonly AiTaskStatus[] = ['DONE', 'CANCELLED'];
const GROUPS = ['open', 'finished'] as const;

export type AiTaskPmSummary = { waiting: number; inProgress: number; failed: number };
export type AiTaskPmItem = {
  id: string;
  kind: string;
  status: AiTaskStatus;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** Name of the PM whose agent holds the claim, or null. */
  claimedBy: string | null;
  /** True for a CLAIMED task whose 30-minute lease ran out: it counts as waiting. */
  leaseExpired: boolean;
  /** True for a QUEUED task that has waited more than 10 minutes: the PM's Claude agent is probably not running. */
  waitingLong: boolean;
  /** False when no handler exists for this kind any more: Retry must not be offered. */
  requeueable: boolean;
  /** For the PM page only. May name a trainee. */
  label: string;
};

const HTTP_BY_CODE: Record<string, 'not_found' | 'conflict'> = {
  not_found: 'not_found',
  not_requeueable: 'conflict',
  unsupported_kind: 'conflict',
  not_cancellable: 'conflict',
  active_task_exists: 'conflict',
};

/** The PM's view of the AI task queue. Every query carries the workspaceId of the signed-in PM. */
@Injectable()
export class AiTaskPmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: AiTaskService,
  ) {}

  /** waiting = QUEUED + CLAIMED with an expired lease; inProgress = CLAIMED with a live lease; failed = FAILED. */
  async summary(actor: AuthUserPayload): Promise<AiTaskPmSummary> {
    const { workspaceId } = actor;
    const cutoff = new Date(Date.now() - AI_TASK_LEASE_MS);
    const [queued, expired, inProgress, failed] = await Promise.all([
      this.prisma.aiTask.count({ where: { workspaceId, status: 'QUEUED' } }),
      this.prisma.aiTask.count({ where: { workspaceId, status: 'CLAIMED', claimedAt: { lt: cutoff } } }),
      this.prisma.aiTask.count({ where: { workspaceId, status: 'CLAIMED', claimedAt: { gte: cutoff } } }),
      this.prisma.aiTask.count({ where: { workspaceId, status: 'FAILED' } }),
    ]);
    return { waiting: queued + expired, inProgress, failed };
  }

  async list(actor: AuthUserPayload, status?: string, limit?: string, group?: string): Promise<AiTaskPmItem[]> {
    const { workspaceId } = actor;
    if (status !== undefined && !STATUSES.includes(status as AiTaskStatus)) throw new BadRequestException('Unknown status.');
    if (group !== undefined && !(GROUPS as readonly string[]).includes(group)) throw new BadRequestException('Unknown group.');
    if (status !== undefined && group !== undefined) throw new BadRequestException('Give a status or a group, not both.');
    const parsed = limit === undefined ? LIST_MAX : Number(limit);
    if (!Number.isFinite(parsed)) throw new BadRequestException('limit must be a number.');
    const take = Math.min(Math.max(Math.trunc(parsed), 1), LIST_MAX);

    let rows: AiTaskRecord[] = [];
    if (group === 'finished') {
      rows = await this.prisma.aiTask.findMany({
        where: { workspaceId, status: { in: [...FINISHED] } },
        orderBy: { updatedAt: 'desc' },
        take,
      });
    } else {
      for (const wanted of status ? [status as AiTaskStatus] : OPEN_ORDER) {
        if (rows.length >= take) break;
        rows = rows.concat(
          await this.prisma.aiTask.findMany({
            where: { workspaceId, status: wanted },
            orderBy: { createdAt: 'desc' },
            take: take - rows.length,
          }),
        );
      }
    }
    const pmIds = [...new Set(rows.flatMap((row) => (row.claimedByPmId ? [row.claimedByPmId] : [])))];
    const pms = pmIds.length
      ? await this.prisma.pm.findMany({ where: { workspaceId, pmId: { in: pmIds } }, select: { pmId: true, name: true } })
      : [];
    const names = new Map(pms.map((pm) => [pm.pmId, pm.name]));
    const cutoff = Date.now() - AI_TASK_LEASE_MS;
    const waitCutoff = Date.now() - AGENT_WAIT_MS;
    return this.prisma.$transaction(async (tx) => {
      const labels = await this.tasks.labelsFor(rows, tx);
      return rows.map((row) => ({
          id: row.id,
          kind: row.kind,
          status: row.status,
          attempts: row.attempts,
          lastError: row.lastError,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          claimedBy: row.claimedByPmId ? (names.get(row.claimedByPmId) ?? null) : null,
          leaseExpired: row.status === 'CLAIMED' && row.claimedAt !== null && row.claimedAt.getTime() < cutoff,
          waitingLong: row.status === 'QUEUED' && row.updatedAt.getTime() < waitCutoff,
          requeueable: this.tasks.supports(row.kind),
          label: labels.get(row.id) ?? row.kind,
      }));
    });
  }

  async requeue(actor: AuthUserPayload, id: string) {
    const outcome = await this.tasks.requeue({ workspaceId: actor.workspaceId, pmId: actor.sub }, id);
    if (!outcome.ok) throw httpError(outcome);
    return { id: outcome.value.id, status: outcome.value.status };
  }

  async cancel(actor: AuthUserPayload, id: string) {
    const outcome = await this.tasks.cancel({ workspaceId: actor.workspaceId, pmId: actor.sub }, id);
    if (!outcome.ok) throw httpError(outcome);
    return { id: outcome.value.id, status: outcome.value.status };
  }
}

function httpError(failure: AiTaskFailure) {
  return HTTP_BY_CODE[failure.code] === 'not_found'
    ? new NotFoundException(failure.message)
    : new ConflictException(failure.code === 'unsupported_kind' ? 'This kind of task is no longer used.' : failure.message);
}
