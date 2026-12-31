import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../../src/prisma/prisma.service.js';
import type { AuthUserPayload } from '../../../../src/modules/identity/types.js';
import { AiTaskPmService } from '../../../../src/modules/ai-tasks/ai-task-pm.service.js';
import { AI_TASK_LEASE_MS, fail, type AiTaskService } from '../../../../src/modules/ai-tasks/ai-task.service.js';

const actor = { sub: 'PM1', sid: 's', workspaceId: 'W1', role: 'PM' } as AuthUserPayload;

function setup() {
  const aiTask = { count: vi.fn(), findMany: vi.fn().mockResolvedValue([]) };
  const pm = { findMany: vi.fn().mockResolvedValue([{ pmId: 'PM2', name: 'Agent PM' }]) };
  const prisma = { aiTask, pm, $transaction: vi.fn(async (work: (tx: unknown) => unknown) => work({})) };
  const tasks = {
    labelsFor: vi.fn(async (rows: { id: string }[]) => new Map(rows.map((r) => [r.id, 'Skill Assessment question set for Rina']))),
    supports: vi.fn(() => true),
    requeue: vi.fn(),
    cancel: vi.fn(),
  };
  const service = new AiTaskPmService(prisma as unknown as PrismaService, tasks as unknown as AiTaskService);
  return { service, aiTask, pm, tasks };
}

describe('AiTaskPmService.summary', () => {
  it('counts waiting (QUEUED + expired claims), in progress (live claims) and failed, all inside the workspace', async () => {
    const { service, aiTask } = setup();
    aiTask.count.mockImplementation(async ({ where }: { where: { status: string; claimedAt?: { lt?: Date; gte?: Date } } }) => {
      if (where.status === 'QUEUED') return 2;
      if (where.status === 'FAILED') return 4;
      return where.claimedAt?.lt ? 1 : 3;
    });
    await expect(service.summary(actor)).resolves.toEqual({ waiting: 3, inProgress: 3, failed: 4 });
    for (const [{ where }] of aiTask.count.mock.calls) expect(where.workspaceId).toBe('W1');
    const lease = aiTask.count.mock.calls.map(([{ where }]) => where.claimedAt).filter(Boolean);
    expect(Date.now() - lease[0].lt.getTime()).toBeGreaterThanOrEqual(AI_TASK_LEASE_MS - 50);
  });
});

describe('AiTaskPmService.list', () => {
  const row = (changes: Record<string, unknown> = {}) => ({
    id: 'T1', workspaceId: 'W1', kind: 'QUESTION_SET', targetId: 'V1', status: 'FAILED', attempts: 3, lastError: 'validation_failed: x',
    claimedByPmId: 'PM2', claimedAt: new Date(), createdAt: new Date(), updatedAt: new Date(), ...changes,
  });

  it('maps rows with the label and the claiming PM name, and does not expose targetId or workspaceId', async () => {
    const { service, aiTask } = setup();
    aiTask.findMany.mockResolvedValueOnce([row()]).mockResolvedValue([]);
    const [item] = await service.list(actor);
    expect(item).toMatchObject({ id: 'T1', status: 'FAILED', attempts: 3, claimedBy: 'Agent PM', label: 'Skill Assessment question set for Rina', leaseExpired: false });
    expect(item).not.toHaveProperty('targetId');
    expect(item).not.toHaveProperty('workspaceId');
  });

  it('lists the open tasks by default (FAILED first, then QUEUED, CLAIMED), newest first, scoped by workspace, at most 50', async () => {
    const { service, aiTask } = setup();
    await service.list(actor, undefined, '500');
    const calls = aiTask.findMany.mock.calls.map(([call]) => call);
    expect(calls.map((call) => call.where.status)).toEqual(['FAILED', 'QUEUED', 'CLAIMED']);
    expect(calls.every((call) => call.where.workspaceId === 'W1' && call.orderBy.createdAt === 'desc' && call.take === 50)).toBe(true);
  });

  it('group=finished lists DONE and CANCELLED in one query, newest change first, scoped by workspace; group=open is the default', async () => {
    const { service, aiTask } = setup();
    await service.list(actor, undefined, undefined, 'finished');
    expect(aiTask.findMany).toHaveBeenCalledTimes(1);
    expect(aiTask.findMany.mock.calls[0]?.[0]).toMatchObject({ where: { workspaceId: 'W1', status: { in: ['DONE', 'CANCELLED'] } }, orderBy: { updatedAt: 'desc' }, take: 50 });
    aiTask.findMany.mockClear();
    await service.list(actor, undefined, undefined, 'open');
    expect(aiTask.findMany.mock.calls.map(([call]) => call.where.status)).toEqual(['FAILED', 'QUEUED', 'CLAIMED']);
  });

  it('refuses an unknown group, and a status together with a group', async () => {
    const { service } = setup();
    await expect(service.list(actor, undefined, undefined, 'all')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.list(actor, 'DONE', undefined, 'finished')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('marks a QUEUED task that has waited more than 10 minutes as waitingLong, and nothing else', async () => {
    const { service, aiTask } = setup();
    const old = new Date(Date.now() - 11 * 60_000);
    const fresh = new Date(Date.now() - 9 * 60_000);
    aiTask.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      row({ id: 'Q1', status: 'QUEUED', updatedAt: old }), row({ id: 'Q2', status: 'QUEUED', updatedAt: fresh }),
    ]).mockResolvedValueOnce([row({ id: 'C1', status: 'CLAIMED', updatedAt: old })]);
    const items = await service.list(actor);
    expect(items.map((item) => [item.id, item.waitingLong])).toEqual([['Q1', true], ['Q2', false], ['C1', false]]);
  });

  it('stops asking once the limit is filled, and rejects an unknown status', async () => {
    const { service, aiTask } = setup();
    aiTask.findMany.mockResolvedValueOnce([row(), row({ id: 'T2' })]);
    await service.list(actor, undefined, '2');
    expect(aiTask.findMany).toHaveBeenCalledTimes(1);
    await expect(service.list(actor, 'NOPE')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('AiTaskPmService requeue and cancel', () => {
  it('uses workspaceId and pmId from the signed-in PM', async () => {
    const { service, tasks } = setup();
    tasks.requeue.mockResolvedValue({ ok: true, value: { id: 'T1', status: 'QUEUED' } });
    await expect(service.requeue(actor, 'T1')).resolves.toEqual({ id: 'T1', status: 'QUEUED' });
    expect(tasks.requeue).toHaveBeenCalledWith({ workspaceId: 'W1', pmId: 'PM1' }, 'T1');
  });

  it.each([
    ['not_found', NotFoundException],
    ['not_requeueable', ConflictException],
    ['unsupported_kind', ConflictException],
    ['not_cancellable', ConflictException],
    ['active_task_exists', ConflictException],
  ])('maps %s to the right HTTP error', async (code, error) => {
    const { service, tasks } = setup();
    tasks.requeue.mockResolvedValue(fail(code));
    tasks.cancel.mockResolvedValue(fail(code));
    await expect(service.requeue(actor, 'T1')).rejects.toBeInstanceOf(error);
    await expect(service.cancel(actor, 'T1')).rejects.toBeInstanceOf(error);
  });
});
