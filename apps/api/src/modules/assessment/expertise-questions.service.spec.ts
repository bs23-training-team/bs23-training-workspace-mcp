import { ConflictException, HttpException } from '@nestjs/common';
import type { AiTaskService } from '../ai-tasks/ai-task.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { ExpertiseQuestionsService } from './expertise-questions.service.js';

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

function setup(row: unknown, latest: unknown = null) {
  const prisma = {
    expertiseVersion: { findFirst: vi.fn().mockResolvedValue(row) },
    aiTask: { findFirst: vi.fn().mockResolvedValue(latest) },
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

  it.each(['FAILED', 'CANCELLED'])('does not queue again after a %s task, and still answers PREPARING', async (status) => {
    const { service, aiTasks } = setup(ready(), { status });
    await expect(service.generate(actor, 'V1')).resolves.toEqual({ status: 'PREPARING' });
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
