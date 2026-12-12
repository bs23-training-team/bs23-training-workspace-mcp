import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiCourseService } from './ai-course.service.js';

function setup(env: Record<string, string> = {}) {
  const tx = { aiCourseDraft: { create: vi.fn().mockResolvedValue({ id: 'd1', status: 'OUTLINING' }) } };
  const prisma = {
    aiCourseDraft: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn().mockImplementation(async (work: (t: unknown) => unknown) => work(tx)),
  };
  const aiTasks = { enqueue: vi.fn().mockResolvedValue({ created: true }) };
  const courseService = {
    findByTitle: vi.fn().mockResolvedValue(null),
    findOne: vi.fn().mockResolvedValue({ id: 'c1' }),
  };
  const service = new AiCourseService(
    new ConfigService(env),
    prisma as never,
    aiTasks as never,
    courseService as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, prisma, tx, aiTasks, courseService };
}

describe('AiCourseService.start', () => {
  it('creates a draft and enqueues COURSE_OUTLINE in one transaction (5 x 4 outside dev)', async () => {
    const { service, tx, aiTasks } = setup();
    expect(await service.start('w1', ' React ', 'pm-a')).toEqual({ draftId: 'd1', status: 'OUTLINING' });
    expect(tx.aiCourseDraft.create).toHaveBeenCalledWith({
      data: { workspaceId: 'w1', requestedByPmId: 'pm-a', title: 'React', moduleCount: 5, lessonsPerModule: 4 },
    });
    expect(aiTasks.enqueue).toHaveBeenCalledWith('w1', 'COURSE_OUTLINE', 'd1', tx, expect.any(String));
  });

  it('uses 2 x 2 when AI_DEV_SMALL is true', async () => {
    const { service, tx } = setup({ AI_DEV_SMALL: 'true' });
    await service.start('w1', 'React', 'pm-b');
    expect(tx.aiCourseDraft.create.mock.calls[0]?.[0].data).toMatchObject({ moduleCount: 2, lessonsPerModule: 2 });
  });

  it('returns the existing course and writes nothing', async () => {
    const { service, courseService, prisma } = setup();
    courseService.findByTitle.mockResolvedValue({ id: 'c-existing' });
    expect(await service.start('w1', 'React', 'pm-c')).toEqual({ id: 'c1' });
    expect(courseService.findOne).toHaveBeenCalledWith('w1', 'c-existing');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns the open draft of the same title instead of starting another', async () => {
    const { service, prisma } = setup();
    prisma.aiCourseDraft.findFirst.mockResolvedValue({ id: 'd-open', status: 'WRITING' });
    expect(await service.start('w1', 'react', 'pm-d')).toEqual({ draftId: 'd-open', status: 'WRITING' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 429 when a PM starts a fourth generation in an hour', async () => {
    const { service } = setup();
    for (let i = 0; i < 3; i += 1) await service.start('w-limit', `React ${i}`, 'pm-limit');
    const error = await service.start('w-limit', 'React 4', 'pm-limit').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
  });
});

describe('AiCourseService.keepReachable', () => {
  afterEach(() => vi.restoreAllMocks());

  it('drops http links, bad urls and duplicates without checking them', async () => {
    const { service } = setup();
    const check = vi.spyOn(service, 'isReachable').mockResolvedValue(true);
    const kept = await service.keepReachable([
      { source: 'plain', url: 'http://example.com/a' },
      { source: 'broken', url: 'not a url' },
      { source: 'ok', url: 'https://example.com/b' },
      { source: 'again', url: 'https://example.com/b' },
    ]);
    expect(kept).toEqual([{ source: 'ok', url: 'https://example.com/b' }]);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('drops the links that do not answer, in parallel', async () => {
    const { service } = setup();
    vi.spyOn(service, 'isReachable').mockImplementation(async (url) => url.endsWith('/up'));
    const kept = await service.keepReachable([
      { source: 'up', url: 'https://example.com/up' },
      { source: 'down', url: 'https://example.com/down' },
    ]);
    expect(kept).toEqual([{ source: 'up', url: 'https://example.com/up' }]);
  });

  it('refuses a private address through the SSRF guard', async () => {
    const { service } = setup();
    expect(await service.isReachable('https://127.0.0.1/')).toBe(false);
  });
});
