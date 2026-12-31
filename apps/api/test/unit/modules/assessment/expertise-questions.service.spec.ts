import { ConflictException, HttpException } from '@nestjs/common';
import type { AiTaskService } from '../../../../src/modules/ai-tasks/ai-task.service.js';
import type { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { ExpertiseQuestionsService } from '../../../../src/modules/assessment/expertise-questions.service.js';

const actor = { sub: 'U1', workspaceId: 'W1', role: 'USER', sid: 's' } as never;

const ready = (changes: Record<string, unknown> = {}) => ({
  status: 'READY_TO_START',
  retakeRequestId: null,
  questionsGeneratedAt: null,
  intake: { q1: 'x' },
  durationMin: 15,
  totalMarks: 20,
  startedAt: null,
  _count: { allocatedQuestions: 0 },
  ...changes,
});

function setup(row: unknown, latest: unknown = null, open: unknown = null) {
  const prisma = {
    expertiseVersion: { findFirst: vi.fn().mockResolvedValue(row) },
    aiTask: {
      // First read: an open (QUEUED or CLAIMED) task. Second read: the latest task.
      findFirst: vi.fn(async ({ where }: { where: { status?: unknown } }) => (where.status ? open : latest)),
    },
  };
  const aiTasks = { enqueue: vi.fn().mockResolvedValue({}) };
  const service = new ExpertiseQuestionsService(prisma as unknown as PrismaService, aiTasks as unknown as AiTaskService);
  return { service, aiTasks, prisma };
}

describe('ExpertiseQuestionsService.generate', () => {
  it('answers READY with the count when questions exist, without enqueueing', async () => {
    const { service, aiTasks } = setup(ready({ _count: { allocatedQuestions: 7 } }));
    await expect(service.generate(actor, 'V1')).resolves.toEqual({ status: 'READY', questionCount: 7 });
    expect(aiTasks.enqueue).not.toHaveBeenCalled();
  });

  it('answers PREPARING and makes sure an open task exists', async () => {
    const { service, aiTasks } = setup(ready());
    await expect(service.generate(actor, 'V1')).resolves.toEqual({ status: 'PREPARING' });
    expect(aiTasks.enqueue).toHaveBeenCalledWith('W1', 'QUESTION_SET', 'V1');
  });

  it('answers PREPARING without enqueueing when a task is already open', async () => {
    const { service, aiTasks } = setup(ready(), { status: 'FAILED' }, { id: 'T1' });
    await expect(service.generate(actor, 'V1')).resolves.toEqual({ status: 'PREPARING' });
    expect(aiTasks.enqueue).not.toHaveBeenCalled();
  });

  it.each(['FAILED', 'CANCELLED'])('answers WAITING_FOR_PM after a %s task and does not queue again', async (status) => {
    const { service, aiTasks } = setup(ready(), { status });
    await expect(service.generate(actor, 'V1')).resolves.toEqual({ status: 'WAITING_FOR_PM' });
    expect(aiTasks.enqueue).not.toHaveBeenCalled();
  });

  it('refuses an assessment that is not ready, or has no About you yet', async () => {
    await expect(setup(ready({ status: 'IN_PROGRESS' })).service.generate(actor, 'V1')).rejects.toBeInstanceOf(ConflictException);
    await expect(setup(ready({ intake: null })).service.generate(actor, 'V1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('allows five checks a minute, then answers 429', async () => {
    const { service } = setup(ready());
    for (let index = 0; index < 5; index++) await service.generate(actor, 'V1');
    await expect(service.generate(actor, 'V1')).rejects.toBeInstanceOf(HttpException);
  });
});
