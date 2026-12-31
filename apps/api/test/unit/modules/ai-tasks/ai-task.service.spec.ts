import { Prisma } from '../../../../src/generated/prisma/client.js';
import type { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { AiTaskHandlerRegistry } from '../../../../src/modules/ai-tasks/ai-task-handler.registry.js';
import {
  AGENT_WAIT_MS,
  AI_TASK_LAST_ERROR_MAX,
  AI_TASK_LEASE_MS,
  AI_TASK_MAX_ATTEMPTS,
  AiTaskService,
  isAgentSilent,
  leaseExpiresAt,
} from '../../../../src/modules/ai-tasks/ai-task.service.js';
import type { NotificationsService } from '../../../../src/modules/notifications/notifications.service.js';
import { AiTaskRejection, type AiTaskHandler, type AiTaskRecord } from '../../../../src/modules/ai-tasks/ai-task.types.js';

const actor = { workspaceId: 'W1', pmId: 'PM1', tokenId: 'T1' };

const task = (changes: Partial<AiTaskRecord> = {}): AiTaskRecord => ({
  id: 'A1',
  workspaceId: 'W1',
  kind: 'QUESTION_SET',
  targetId: 'target',
  status: 'QUEUED',
  claimedByPmId: null,
  claimedAt: null,
  completedAt: null,
  attempts: 0,
  lastError: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  ...changes,
});

function setup() {
  const aiTask = {
    findFirst: vi.fn(),
    findFirstOrThrow: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    updateManyAndReturn: vi.fn(),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  };
  const aiTaskEvent = { create: vi.fn().mockResolvedValue({}), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) };
  const tx = { aiTask, aiTaskEvent, $executeRaw: vi.fn().mockResolvedValue(1) };
  const prisma = { aiTask, $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => work(tx)) };
  const registry = new AiTaskHandlerRegistry();
  const notifications = { notifyAllPms: vi.fn().mockResolvedValue(1) };
  const service = new AiTaskService(prisma as unknown as PrismaService, registry, notifications as unknown as NotificationsService);
  const events = () => aiTaskEvent.create.mock.calls.map(([call]) => call.data);
  return { aiTask, aiTaskEvent, tx, registry, service, events, prisma, notifications };
}

const handler = (changes: Partial<AiTaskHandler> = {}): AiTaskHandler => ({
  kind: 'QUESTION_SET',
  summary: () => 'fake',
  getContext: async () => ({ hello: 'world' }),
  save: async () => ({ saved: true }),
  ...changes,
});

describe('AiTaskService.claim', () => {
  it('supportedKinds lists the AiTaskKind values that have a handler, in enum order', () => {
    const { service, registry } = setup();
    expect(service.supportedKinds()).toEqual([]);
    registry.register({ kind: 'COURSE_OUTLINE' } as never);
    registry.register({ kind: 'QUESTION_SET' } as never);
    expect(service.supportedKinds()).toEqual(['QUESTION_SET', 'COURSE_OUTLINE']);
  });

  it('claims with one conditional update: QUEUED, or CLAIMED with a lease older than 30 minutes', async () => {
    const { aiTask, service, events, registry } = setup();
    registry.register(handler());
    aiTask.findFirst.mockResolvedValueOnce(task());
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task({ status: 'CLAIMED', claimedByPmId: 'PM1', attempts: 1, claimedAt: new Date() }));

    const before = Date.now();
    const result = await service.claim(actor, 'A1');

    expect(result.ok).toBe(true);
    const { where, data } = aiTask.updateMany.mock.calls[0][0];
    expect(where).toMatchObject({ id: 'A1', workspaceId: 'W1' });
    expect(where.OR[0]).toEqual({ status: 'QUEUED' });
    expect(where.OR[1].status).toBe('CLAIMED');
    const cutoff: Date = where.OR[1].claimedAt.lt;
    expect(before - cutoff.getTime()).toBeGreaterThanOrEqual(AI_TASK_LEASE_MS - 5);
    expect(before - cutoff.getTime()).toBeLessThan(AI_TASK_LEASE_MS + 1000);
    expect(data).toMatchObject({ status: 'CLAIMED', claimedByPmId: 'PM1' });
    expect(data).not.toHaveProperty('attempts');
    expect(events()).toEqual([expect.objectContaining({ action: 'CLAIMED', pmId: 'PM1', tokenId: 'T1', taskId: 'A1' })]);
  });

  it('does not count a reclaim as an attempt', async () => {
    const { aiTask, service, registry } = setup();
    registry.register(handler());
    aiTask.findFirst.mockResolvedValueOnce(task({ status: 'CLAIMED', claimedByPmId: 'PM2', claimedAt: new Date(0), attempts: 2 }));
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task({ status: 'CLAIMED', claimedByPmId: 'PM1', attempts: 2 }));
    await service.claim(actor, 'A1');
    expect(aiTask.updateMany.mock.calls[0][0].data).not.toHaveProperty('attempts');
  });

  it('writes RECLAIMED when it takes over an expired claim', async () => {
    const { aiTask, service, events, registry } = setup();
    registry.register(handler());
    aiTask.findFirst.mockResolvedValueOnce(task({ status: 'CLAIMED', claimedByPmId: 'PM2', claimedAt: new Date(0) }));
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task({ status: 'CLAIMED', claimedByPmId: 'PM1', attempts: 2 }));
    await service.claim(actor, 'A1');
    expect(events()[0]).toMatchObject({ action: 'RECLAIMED', detail: { attempts: 2 } });
  });

  it('answers not_found, already_claimed and not_claimable', async () => {
    const a = setup();
    a.aiTask.findFirst.mockResolvedValueOnce(null);
    expect(await a.service.claim(actor, 'X')).toMatchObject({ ok: false, code: 'not_found' });
    expect(a.aiTask.updateMany).not.toHaveBeenCalled();

    const b = setup();
    b.registry.register(handler());
    b.aiTask.findFirst.mockResolvedValueOnce(task({ status: 'CLAIMED', claimedAt: new Date() })).mockResolvedValueOnce(task({ status: 'CLAIMED', claimedAt: new Date() }));
    b.aiTask.updateMany.mockResolvedValue({ count: 0 });
    expect(await b.service.claim(actor, 'A1')).toMatchObject({ ok: false, code: 'already_claimed' });

    for (const status of ['DONE', 'FAILED', 'CANCELLED'] as const) {
      const c = setup();
      c.registry.register(handler());
      c.aiTask.findFirst.mockResolvedValue(task({ status }));
      c.aiTask.updateMany.mockResolvedValue({ count: 0 });
      expect(await c.service.claim(actor, 'A1')).toMatchObject({ ok: false, code: 'not_claimable' });
      expect(c.events()).toEqual([]);
    }
  });

  it('computes when the lease ends', () => {
    const claimedAt = new Date('2026-01-01T10:00:00Z');
    expect(leaseExpiresAt({ claimedAt })?.toISOString()).toBe('2026-01-01T10:30:00.000Z');
    expect(leaseExpiresAt({ claimedAt: null })).toBeNull();
  });
});

describe('AiTaskService.reject', () => {
  it('counts an attempt, stores the message and keeps the task CLAIMED below the limit', async () => {
    const { aiTask, service, events, registry } = setup();
    registry.register(handler());
    aiTask.updateManyAndReturn.mockResolvedValue([task({ status: 'CLAIMED', attempts: 2 })]);
    const result = await service.reject(actor, 'A1', 'validation_failed', 'The question set is incomplete.');
    expect(result).toMatchObject({ ok: true, value: { failed: false } });
    const call = aiTask.updateManyAndReturn.mock.calls[0][0];
    expect(call.where).toMatchObject({ id: 'A1', workspaceId: 'W1', status: 'CLAIMED', claimedByPmId: 'PM1' });
    expect(call.data).toMatchObject({ attempts: { increment: 1 }, lastError: 'validation_failed: The question set is incomplete.' });
    expect(aiTask.update).not.toHaveBeenCalled();
    expect(events()).toEqual([expect.objectContaining({ action: 'REJECTED', detail: { code: 'validation_failed', attempts: 2 } })]);
  });

  it(`fails the task when attempts reach ${AI_TASK_MAX_ATTEMPTS}`, async () => {
    const { aiTask, service, events, registry } = setup();
    registry.register(handler());
    aiTask.updateManyAndReturn.mockResolvedValue([task({ status: 'CLAIMED', attempts: AI_TASK_MAX_ATTEMPTS })]);
    aiTask.update.mockResolvedValue(task({ status: 'FAILED', attempts: AI_TASK_MAX_ATTEMPTS }));
    const result = await service.reject(actor, 'A1', 'validation_failed', 'bad');
    expect(result).toMatchObject({ ok: true, value: { failed: true } });
    expect(aiTask.update.mock.calls[0][0].data).toEqual({ status: 'FAILED' });
    expect(events()[0]).toMatchObject({ action: 'FAILED' });
  });

  it('asks the handler to drop what it kept when the task fails', async () => {
    const { aiTask, service, registry } = setup();
    const onFail = vi.fn().mockResolvedValue(undefined);
    registry.register(handler({ onFail }));
    aiTask.updateManyAndReturn.mockResolvedValue([task({ status: 'CLAIMED', attempts: AI_TASK_MAX_ATTEMPTS })]);
    aiTask.update.mockResolvedValue(task({ status: 'FAILED', attempts: AI_TASK_MAX_ATTEMPTS }));
    await service.reject(actor, 'A1', 'validation_failed', 'bad');
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it('does not call onFail while attempts are left', async () => {
    const { aiTask, service, registry } = setup();
    const onFail = vi.fn();
    registry.register(handler({ onFail }));
    aiTask.updateManyAndReturn.mockResolvedValue([task({ status: 'CLAIMED', attempts: 2 })]);
    await service.reject(actor, 'A1', 'validation_failed', 'bad');
    expect(onFail).not.toHaveBeenCalled();
  });

  it('fails at once when the rejection is fatal', async () => {
    const { aiTask, service } = setup();
    aiTask.updateManyAndReturn.mockResolvedValue([task({ status: 'CLAIMED', attempts: 1 })]);
    aiTask.update.mockResolvedValue(task({ status: 'FAILED' }));
    expect(await service.reject(actor, 'A1', 'assessment_not_ready', 'gone', true)).toMatchObject({ ok: true, value: { failed: true } });
  });

  it(`stores at most ${AI_TASK_LAST_ERROR_MAX} characters of the error`, async () => {
    const { aiTask, service } = setup();
    aiTask.updateManyAndReturn.mockResolvedValue([task({ status: 'CLAIMED', attempts: 1 })]);
    await service.reject(actor, 'A1', 'validation_failed', 'x'.repeat(2000));
    expect(aiTask.updateManyAndReturn.mock.calls[0][0].data.lastError).toHaveLength(AI_TASK_LAST_ERROR_MAX);
  });

  it('refuses when the caller does not hold the claim', async () => {
    const { aiTask, service, events } = setup();
    aiTask.updateManyAndReturn.mockResolvedValue([]);
    expect(await service.reject(actor, 'A1', 'c', 'm')).toMatchObject({ ok: false, code: 'not_claimed_by_you' });
    expect(events()).toEqual([]);
  });
});

describe('AiTaskService.saveResult', () => {
  const claimed = () => task({ status: 'CLAIMED', claimedByPmId: 'PM1', claimedAt: new Date(), attempts: 1 });

  it('completes and saves in one transaction and writes SAVED', async () => {
    const { aiTask, registry, service, events, tx } = setup();
    const save = vi.fn().mockResolvedValue({ questionCount: 3 });
    registry.register(handler({ save }));
    aiTask.findFirst.mockResolvedValue(claimed());
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task({ status: 'DONE', claimedByPmId: 'PM1' }));
    const result = await service.saveResult(actor, 'A1', { questions: [] });
    expect(result).toMatchObject({ ok: true, value: { output: { questionCount: 3 } } });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ status: 'DONE' }), { questions: [] }, tx, undefined);
    expect(aiTask.updateMany.mock.calls[0][0].where).toMatchObject({ status: 'CLAIMED', claimedByPmId: 'PM1', workspaceId: 'W1' });
    expect(events().map((event) => event.action)).toEqual(['SAVED']);
  });

  it('keeps a staged part: no completion, the claim is renewed and the rejected-save count goes back to 0', async () => {
    const { aiTask, registry, service, events } = setup();
    const save = vi.fn();
    const stage = vi.fn().mockResolvedValue({ output: { batch: 1, complete: false } });
    registry.register(handler({ save, stage }));
    aiTask.findFirst.mockResolvedValue(claimed());
    aiTask.update.mockResolvedValue(task({ status: 'CLAIMED', claimedByPmId: 'PM1', attempts: 0 }));
    const result = await service.saveResult(actor, 'A1', { questions: [] }, { batch: 1 });
    expect(result).toMatchObject({ ok: true, value: { output: { batch: 1, complete: false } } });
    expect(stage).toHaveBeenCalledWith(expect.anything(), { questions: [] }, expect.anything(), { batch: 1 });
    expect(save).not.toHaveBeenCalled();
    expect(aiTask.updateMany).not.toHaveBeenCalled();
    expect(aiTask.update.mock.calls[0][0].data).toMatchObject({ attempts: 0, claimedAt: expect.any(Date) });
    expect(events().map((event) => event.action)).toEqual(['SAVED']);
  });

  it('completes and saves when stage says the result is complete', async () => {
    const { aiTask, registry, service } = setup();
    const save = vi.fn().mockResolvedValue({ questionCount: 12 });
    registry.register(handler({ save, stage: vi.fn().mockResolvedValue(undefined) }));
    aiTask.findFirst.mockResolvedValue(claimed());
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task({ status: 'DONE', claimedByPmId: 'PM1' }));
    await expect(service.saveResult(actor, 'A1', {}, { batch: 2 })).resolves.toMatchObject({ ok: true, value: { output: { questionCount: 12 } } });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('runs afterCommit after the save, with the saved task and output', async () => {
    const { aiTask, registry, service } = setup();
    const afterCommit = vi.fn().mockResolvedValue(undefined);
    registry.register(handler({ save: async () => ({ saved: 1 }), afterCommit }));
    aiTask.findFirst.mockResolvedValue(claimed());
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task({ status: 'DONE', claimedByPmId: 'PM1' }));
    const result = await service.saveResult(actor, 'A1', {});
    expect(result).toMatchObject({ ok: true });
    expect(afterCommit).toHaveBeenCalledWith(expect.objectContaining({ status: 'DONE' }), { saved: 1 });
  });

  it('logs an afterCommit error and still answers success', async () => {
    const { aiTask, registry, service } = setup();
    registry.register(handler({ afterCommit: async () => { throw new Error('boom'); } }));
    aiTask.findFirst.mockResolvedValue(claimed());
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task({ status: 'DONE', claimedByPmId: 'PM1' }));
    expect(await service.saveResult(actor, 'A1', {})).toMatchObject({ ok: true });
  });

  it('does not run afterCommit when the save is rejected', async () => {
    const { aiTask, registry, service } = setup();
    const afterCommit = vi.fn();
    registry.register(handler({ save: async () => { throw new AiTaskRejection('validation_failed', 'No.'); }, afterCommit }));
    aiTask.findFirst.mockResolvedValue(claimed());
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task({ status: 'DONE', claimedByPmId: 'PM1' }));
    aiTask.updateManyAndReturn.mockResolvedValue([task({ status: 'CLAIMED', attempts: 2 })]);
    await service.saveResult(actor, 'A1', {});
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it('turns a handler rejection into a counted attempt after the save is rolled back', async () => {
    const { aiTask, registry, service, prisma, events } = setup();
    registry.register(handler({ save: async () => { throw new AiTaskRejection('validation_failed', 'Repeated question.'); } }));
    aiTask.findFirst.mockResolvedValue(claimed());
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task({ status: 'DONE', claimedByPmId: 'PM1' }));
    aiTask.updateManyAndReturn.mockResolvedValue([task({ status: 'CLAIMED', attempts: 2 })]);
    const result = await service.saveResult(actor, 'A1', {});
    expect(result).toEqual({ ok: false, code: 'validation_failed', message: 'Repeated question.', taskFailed: false });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(events().map((event) => event.action)).toEqual(['SAVED', 'REJECTED']);
  });

  it('answers not_found, already_completed, unsupported_kind and not_claimed_by_you', async () => {
    const a = setup();
    a.aiTask.findFirst.mockResolvedValue(null);
    expect(await a.service.saveResult(actor, 'X', {})).toMatchObject({ code: 'not_found' });

    const b = setup();
    b.aiTask.findFirst.mockResolvedValue(task({ status: 'DONE' }));
    expect(await b.service.saveResult(actor, 'A1', {})).toMatchObject({ code: 'already_completed' });

    const c = setup();
    c.aiTask.findFirst.mockResolvedValue(claimed());
    expect(await c.service.saveResult(actor, 'A1', {})).toMatchObject({ code: 'unsupported_kind' });

    const d = setup();
    d.registry.register(handler());
    d.aiTask.findFirst.mockResolvedValue(task({ status: 'CLAIMED', claimedByPmId: 'PM2', claimedAt: new Date() }));
    d.aiTask.updateMany.mockResolvedValue({ count: 0 });
    expect(await d.service.saveResult(actor, 'A1', {})).toMatchObject({ code: 'not_claimed_by_you' });
  });
});

describe('AiTaskService.readContext', () => {
  it('needs a live claim by this PM and writes CONTEXT_READ', async () => {
    const { aiTask, registry, service, events } = setup();
    registry.register(handler());
    aiTask.findFirst.mockResolvedValue(task({ status: 'CLAIMED', claimedByPmId: 'PM1', claimedAt: new Date() }));
    const result = await service.readContext(actor, 'A1');
    expect(result).toMatchObject({ ok: true, value: { context: { hello: 'world' } } });
    expect(events().map((event) => event.action)).toEqual(['CONTEXT_READ']);
  });

  it('fails the task at once when the handler reports a fatal rejection', async () => {
    const { aiTask, registry, service, events } = setup();
    registry.register(handler({ getContext: async () => { throw new AiTaskRejection('target_not_ready', 'Gone.', true); } }));
    const claimed = task({ status: 'CLAIMED', claimedByPmId: 'PM1', claimedAt: new Date() });
    aiTask.findFirst.mockResolvedValue(claimed);
    aiTask.updateManyAndReturn.mockResolvedValue([{ ...claimed, attempts: 1 }]);
    aiTask.update.mockResolvedValue({ ...claimed, attempts: 1, status: 'FAILED' });
    const result = await service.readContext(actor, 'A1');
    expect(result).toMatchObject({ ok: false, code: 'target_not_ready' });
    expect(aiTask.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'FAILED' } }));
    expect(events().map((event) => event.action)).toEqual(['FAILED']);
  });

  it('refuses another PM, an expired lease and a queued task', async () => {
    for (const row of [
      task({ status: 'CLAIMED', claimedByPmId: 'PM2', claimedAt: new Date() }),
      task({ status: 'CLAIMED', claimedByPmId: 'PM1', claimedAt: new Date(Date.now() - AI_TASK_LEASE_MS - 1000) }),
      task({ status: 'QUEUED' }),
    ]) {
      const { aiTask, registry, service, events } = setup();
      registry.register(handler());
      aiTask.findFirst.mockResolvedValue(row);
      expect(await service.readContext(actor, 'A1')).toMatchObject({ ok: false, code: 'not_claimed_by_you' });
      expect(events()).toEqual([]);
    }
  });
});

describe('AiTaskService failure notice', () => {
  it('tells every PM of the workspace when a task becomes FAILED, using the handler pmLabel', async () => {
    const { aiTask, registry, service, notifications, tx } = setup();
    registry.register(handler({ pmLabel: async () => 'Skill Assessment question set for Rina' }));
    const claimed = task({ status: 'CLAIMED', claimedByPmId: 'PM1', claimedAt: new Date() });
    aiTask.updateManyAndReturn.mockResolvedValue([{ ...claimed, attempts: 1 }]);
    aiTask.update.mockResolvedValue({ ...claimed, attempts: 1, status: 'FAILED' });
    await service.reject(actor, 'A1', 'target_not_ready', 'Gone.', true);
    expect(notifications.notifyAllPms).toHaveBeenCalledWith(tx, expect.objectContaining({
      workspaceId: 'W1',
      category: 'Assessment',
      message: 'An AI task failed: Skill Assessment question set for Rina. Open AI tasks to retry it.',
    }));
  });

  it('sends nothing for a rejection that leaves the task CLAIMED', async () => {
    const { aiTask, registry, service, notifications } = setup();
    registry.register(handler());
    const claimed = task({ status: 'CLAIMED', claimedByPmId: 'PM1', claimedAt: new Date() });
    aiTask.updateManyAndReturn.mockResolvedValue([{ ...claimed, attempts: 1 }]);
    await service.reject(actor, 'A1', 'validation_failed', 'Bad.');
    expect(notifications.notifyAllPms).not.toHaveBeenCalled();
  });
});

describe('AiTaskService.list, enqueue, cancel and requeue', () => {
  it('lists only this workspace, and QUEUED includes expired claims', async () => {
    const { aiTask, registry, service } = setup();
    registry.register(handler({ summary: () => 'Question set' }));
    aiTask.findMany.mockResolvedValue([task({ claimedByPmId: 'PM1' }), task({ id: 'A2' })]);
    const items = await service.list(actor, { limit: 500 });
    const call = aiTask.findMany.mock.calls[0][0];
    expect(call.where.workspaceId).toBe('W1');
    expect(call.where.OR).toHaveLength(2);
    expect(call.take).toBe(50);
    expect(items.map((item) => [item.claimedByMe, item.summary])).toEqual([[true, 'Question set'], [false, 'Question set']]);
    await service.list(actor, { status: 'DONE', kind: 'QUESTION_SET' });
    expect(aiTask.findMany.mock.calls[1][0].where).toEqual({ workspaceId: 'W1', kind: 'QUESTION_SET', status: 'DONE' });
  });

  it('enqueue returns the open task instead of creating a second one', async () => {
    const { aiTask, service, events } = setup();
    aiTask.findFirst.mockResolvedValue(task());
    expect(await service.enqueue('W1', 'QUESTION_SET', 'target')).toMatchObject({ created: false });
    expect(aiTask.create).not.toHaveBeenCalled();
    expect(events()).toEqual([]);
  });

  it('enqueue creates the task and CREATED in the transaction it is given', async () => {
    const { aiTask, service, events, tx, prisma } = setup();
    aiTask.findFirst.mockResolvedValue(null);
    aiTask.create.mockResolvedValue(task());
    expect(await service.enqueue('W1', 'QUESTION_SET', 'target', tx as never)).toMatchObject({ created: true });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(events()).toEqual([expect.objectContaining({ action: 'CREATED', pmId: null })]);
  });

  it('enqueue records the PM in CREATED when a PM action queued the task', async () => {
    const { aiTask, service, events, tx } = setup();
    aiTask.findFirst.mockResolvedValue(null);
    aiTask.create.mockResolvedValue(task());
    await service.enqueue('W1', 'QUESTION_SET', 'target', tx as never, 'PM001');
    expect(events()).toEqual([expect.objectContaining({ action: 'CREATED', pmId: 'PM001' })]);
  });

  it('enqueue returns the winner when the unique index refuses a racing insert', async () => {
    const { aiTask, service } = setup();
    aiTask.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(task({ id: 'WINNER' }));
    aiTask.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    expect(await service.enqueue('W1', 'QUESTION_SET', 'target')).toMatchObject({ created: false, task: { id: 'WINNER' } });
  });

  it('cancel moves QUEUED or CLAIMED to CANCELLED and refuses the rest', async () => {
    const a = setup();
    a.aiTask.updateMany.mockResolvedValue({ count: 1 });
    a.aiTask.findFirst.mockResolvedValue(task({ status: 'CANCELLED' }));
    expect(await a.service.cancel(actor, 'A1')).toMatchObject({ ok: true });
    expect(a.aiTask.updateMany.mock.calls[0][0].where.status).toEqual({ in: ['QUEUED', 'CLAIMED'] });
    expect(a.events().map((event) => event.action)).toEqual(['CANCELLED']);

    const b = setup();
    b.aiTask.updateMany.mockResolvedValue({ count: 0 });
    b.aiTask.findFirst.mockResolvedValue(task({ status: 'DONE' }));
    expect(await b.service.cancel(actor, 'A1')).toMatchObject({ ok: false, code: 'not_cancellable' });
  });

  it('requeue puts FAILED or CANCELLED back to QUEUED with attempts 0', async () => {
    const { aiTask, service, events, registry } = setup();
    registry.register(handler());
    aiTask.findFirst.mockResolvedValue(task({ status: 'FAILED', attempts: 3 }));
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task());
    expect(await service.requeue(actor, 'A1')).toMatchObject({ ok: true });
    const { where, data } = aiTask.updateMany.mock.calls[0][0];
    expect(where.status).toEqual({ in: ['FAILED', 'CANCELLED'] });
    expect(data).toMatchObject({ status: 'QUEUED', attempts: 0, lastError: null, claimedByPmId: null, claimedAt: null });
    expect(events().map((event) => event.action)).toEqual(['REQUEUED']);
  });

  it('requeue refuses a task that is not FAILED or CANCELLED, and one whose target has another open task', async () => {
    const a = setup();
    a.registry.register(handler());
    a.aiTask.findFirst.mockResolvedValue(task({ status: 'DONE' }));
    a.aiTask.updateMany.mockResolvedValue({ count: 0 });
    expect(await a.service.requeue(actor, 'A1')).toMatchObject({ ok: false, code: 'not_requeueable' });

    const b = setup();
    b.registry.register(handler());
    b.aiTask.findFirst.mockResolvedValue(task({ status: 'FAILED' }));
    b.aiTask.updateMany.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    expect(await b.service.requeue(actor, 'A1')).toMatchObject({ ok: false, code: 'active_task_exists' });
  });
});

describe('AiTaskService handler hooks on cancel and requeue', () => {
  it('cancel runs onCancel in the same transaction, records its detail and cancels the other open tasks with an event each', async () => {
    const { aiTask, service, events, registry, prisma } = setup();
    const onCancel = vi.fn().mockResolvedValue({ detail: { reason: 'kept' }, alsoCancel: ['B1', 'B2'] });
    registry.register(handler({ onCancel }));
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirst.mockResolvedValue(task({ status: 'CANCELLED' }));
    aiTask.findMany.mockResolvedValue([task({ id: 'B1' }), task({ id: 'B2' })]);
    expect(await service.cancel(actor, 'A1')).toMatchObject({ ok: true });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(events().map((e) => [e.taskId, e.action, e.detail])).toEqual([
      ['A1', 'CANCELLED', { reason: 'kept' }],
      ['B1', 'CANCELLED', { reason: 'kept' }],
      ['B2', 'CANCELLED', { reason: 'kept' }],
    ]);
    expect(aiTask.updateMany.mock.calls[1][0]).toMatchObject({ where: { id: { in: ['B1', 'B2'] } }, data: { status: 'CANCELLED' } });
  });

  it('cancel does not run onCancel for a task that cannot be cancelled', async () => {
    const { aiTask, service, registry } = setup();
    const onCancel = vi.fn();
    registry.register(handler({ onCancel }));
    aiTask.updateMany.mockResolvedValue({ count: 0 });
    aiTask.findFirst.mockResolvedValue(task({ status: 'DONE' }));
    expect(await service.cancel(actor, 'A1')).toMatchObject({ ok: false, code: 'not_cancellable' });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('cancel deletes the task, the other open tasks and their events, and writes no CANCELLED event, when the handler discarded the work', async () => {
    const { aiTask, aiTaskEvent, service, events, registry, prisma } = setup();
    const onCancel = vi.fn().mockResolvedValue({ alsoCancel: ['B1', 'B2'], discarded: true });
    registry.register(handler({ onCancel }));
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirst.mockResolvedValue(task({ status: 'CANCELLED' }));
    aiTask.findMany.mockResolvedValue([task({ id: 'B1' }), task({ id: 'B2' })]);
    expect(await service.cancel(actor, 'A1')).toMatchObject({ ok: true });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(events()).toEqual([]);
    const ids = { in: ['A1', 'B1', 'B2'] };
    expect(aiTaskEvent.deleteMany).toHaveBeenCalledWith({ where: { workspaceId: 'W1', taskId: ids } });
    expect(aiTask.deleteMany).toHaveBeenCalledWith({ where: { workspaceId: 'W1', id: ids } });
    expect(aiTaskEvent.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(aiTask.deleteMany.mock.invocationCallOrder[0]!);
  });

  it('cancel keeps the task and writes the CANCELLED event when the handler did not discard anything', async () => {
    const { aiTask, aiTaskEvent, service, events, registry } = setup();
    registry.register(handler({ onCancel: vi.fn().mockResolvedValue(undefined) }));
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirst.mockResolvedValue(task({ status: 'CANCELLED' }));
    expect(await service.cancel(actor, 'A1')).toMatchObject({ ok: true });
    expect(events().map((e) => e.action)).toEqual(['CANCELLED']);
    expect(aiTask.deleteMany).not.toHaveBeenCalled();
    expect(aiTaskEvent.deleteMany).not.toHaveBeenCalled();
  });

  it('requeue of a CANCELLED task puts it back to QUEUED, with no handler hook in between', async () => {
    const { aiTask, service, registry } = setup();
    registry.register(handler());
    aiTask.findFirst.mockResolvedValue(task({ status: 'CANCELLED' }));
    aiTask.updateMany.mockResolvedValue({ count: 1 });
    aiTask.findFirstOrThrow.mockResolvedValue(task());
    expect(await service.requeue(actor, 'A1')).toMatchObject({ ok: true });
  });
});

describe('AiTaskService for a kind with no handler', () => {
  it('requeue refuses it before changing anything', async () => {
    const { aiTask, service, events } = setup();
    aiTask.findFirst.mockResolvedValue(task({ kind: 'COURSE_LESSON', status: 'CANCELLED' }));
    expect(await service.requeue(actor, 'A1')).toMatchObject({ ok: false, code: 'unsupported_kind' });
    expect(aiTask.updateMany).not.toHaveBeenCalled();
    expect(events()).toEqual([]);
  });

  it('claim refuses it and leaves the task alone', async () => {
    const { aiTask, service, events } = setup();
    aiTask.findFirst.mockResolvedValue(task({ kind: 'COURSE_LESSON', status: 'QUEUED' }));
    expect(await service.claim(actor, 'A1')).toMatchObject({ ok: false, code: 'unsupported_kind' });
    expect(aiTask.updateMany).not.toHaveBeenCalled();
    expect(events()).toEqual([]);
  });

  it('the QUEUED list only asks for kinds that have a handler, and a named kind without one is an empty list', async () => {
    const { aiTask, registry, service } = setup();
    registry.register(handler());
    aiTask.findMany.mockResolvedValue([]);
    await service.list(actor);
    expect(aiTask.findMany.mock.calls[0][0].where.kind).toEqual({ in: ['QUESTION_SET'] });
    await service.list(actor, { kind: 'COURSE_LESSON' });
    expect(aiTask.findMany.mock.calls[1][0].where.kind).toEqual({ in: [] });
    await service.list(actor, { kind: 'QUESTION_SET' });
    expect(aiTask.findMany.mock.calls[2][0].where.kind).toBe('QUESTION_SET');
  });
});


describe('isAgentSilent', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const at = (msAgo: number) => new Date(now - msAgo);

  it('is true for a QUEUED or CLAIMED task untouched for longer than AGENT_WAIT_MS (the 10 minute constant, not the 30 minute lease)', () => {
    expect(AGENT_WAIT_MS).toBe(10 * 60_000);
    expect(isAgentSilent({ status: 'QUEUED', updatedAt: at(AGENT_WAIT_MS + 1) }, now)).toBe(true);
    expect(isAgentSilent({ status: 'CLAIMED', updatedAt: at(AGENT_WAIT_MS + 1) }, now)).toBe(true);
    expect(isAgentSilent({ status: 'CLAIMED', updatedAt: at(AI_TASK_LEASE_MS - 1) }, now)).toBe(true);
  });

  it('is false up to the limit, and for a task that is not waiting for an agent', () => {
    expect(isAgentSilent({ status: 'QUEUED', updatedAt: at(AGENT_WAIT_MS) }, now)).toBe(false);
    expect(isAgentSilent({ status: 'CLAIMED', updatedAt: at(60_000) }, now)).toBe(false);
    for (const status of ['DONE', 'FAILED', 'CANCELLED']) {
      expect(isAgentSilent({ status, updatedAt: at(AI_TASK_LEASE_MS * 2) }, now)).toBe(false);
    }
  });
});
