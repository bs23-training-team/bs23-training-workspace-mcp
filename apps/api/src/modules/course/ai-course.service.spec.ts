import { ConflictException, HttpException, NotFoundException } from '@nestjs/common';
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

describe('AiCourseService.listOpenDrafts', () => {
  function listSetup() {
    const prisma = {
      aiCourseDraft: { findMany: vi.fn() },
      aiCourseLessonDraft: { groupBy: vi.fn().mockResolvedValue([]) },
    };
    const assemble = vi.fn();
    const youtube = { findBestVideos: vi.fn(), getByUrls: vi.fn() };
    const service = new AiCourseService(new ConfigService({}), prisma as never, {} as never, {} as never, youtube as never, {} as never, {} as never);
    (service as unknown as { assemble: unknown }).assemble = assemble;
    return { service, prisma, assemble, youtube };
  }
  const row = (id: string, status: string, at: string) => ({
    id, title: `Course ${id}`, status, createdAt: new Date(at), moduleCount: 2, lessonsPerModule: 2,
  });

  it('asks only for the open drafts of the workspace, newest first, at most 20', async () => {
    const { service, prisma } = listSetup();
    prisma.aiCourseDraft.findMany.mockResolvedValue([]);
    expect(await service.listOpenDrafts('w1')).toEqual([]);
    expect(prisma.aiCourseDraft.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'w1', status: { not: 'DONE' } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    );
    expect(prisma.aiCourseLessonDraft.groupBy).not.toHaveBeenCalled();
  });

  it('counts the lessons ready of each draft with one query that carries the workspace', async () => {
    const { service, prisma } = listSetup();
    prisma.aiCourseDraft.findMany.mockResolvedValue([row('d2', 'WRITING', '2026-12-02T10:00:00Z'), row('d1', 'OUTLINING', '2026-12-01T10:00:00Z')]);
    prisma.aiCourseLessonDraft.groupBy.mockResolvedValue([{ draftId: 'd2', _count: { _all: 3 } }]);
    expect(await service.listOpenDrafts('w1')).toEqual([
      { draftId: 'd2', title: 'Course d2', status: 'WRITING', createdAt: '2026-12-02T10:00:00.000Z', lessonsReady: 3, lessonsTotal: 4 },
      { draftId: 'd1', title: 'Course d1', status: 'OUTLINING', createdAt: '2026-12-01T10:00:00.000Z', lessonsReady: 0, lessonsTotal: 4 },
    ]);
    expect(prisma.aiCourseLessonDraft.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.aiCourseLessonDraft.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'w1', draftId: { in: ['d2', 'd1'] }, status: 'READY' } }),
    );
  });

  it('never builds an ASSEMBLING draft and never calls YouTube', async () => {
    const { service, prisma, assemble, youtube } = listSetup();
    prisma.aiCourseDraft.findMany.mockResolvedValue([row('d3', 'ASSEMBLING', '2026-12-03T10:00:00Z')]);
    const items = await service.listOpenDrafts('w1');
    expect(items[0]?.status).toBe('ASSEMBLING');
    expect(assemble).not.toHaveBeenCalled();
    expect(youtube.findBestVideos).not.toHaveBeenCalled();
    expect(youtube.getByUrls).not.toHaveBeenCalled();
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

describe('AiCourseService.discardDraft', () => {
  function discardSetup(draft: { id: string; status: string } | null, open: string[] = []) {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      aiCourseDraft: { findFirst: vi.fn().mockResolvedValue(draft), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      aiCourseLessonDraft: { findMany: vi.fn().mockResolvedValue([{ id: 'L1' }, { id: 'L2' }]), deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
      aiTask: { findMany: vi.fn().mockResolvedValue(open.map((id) => ({ id }))), updateMany: vi.fn().mockResolvedValue({ count: open.length }), delete: vi.fn(), deleteMany: vi.fn() },
      aiTaskEvent: { createMany: vi.fn() },
    };
    const prisma = { $transaction: vi.fn(async (work: (client: unknown) => unknown) => work(tx)) };
    const service = new AiCourseService(new ConfigService({}), prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    return { service, tx };
  }

  it('cancels the open tasks of the draft and of its lessons, deletes the lessons and then the draft, in one transaction', async () => {
    const { service, tx } = discardSetup({ id: 'D1', status: 'WRITING' }, ['T1', 'T2']);
    await service.discardDraft('w1', 'D1', 'PM1');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.aiTask.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: 'w1', kind: { in: ['COURSE_OUTLINE', 'COURSE_LESSON'] }, targetId: { in: ['D1', 'L1', 'L2'] }, status: { in: ['QUEUED', 'CLAIMED'] } },
    }));
    expect(tx.aiTask.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'CANCELLED' } }));
    expect(tx.aiTaskEvent.createMany).toHaveBeenCalledWith({
      data: [
        { workspaceId: 'w1', taskId: 'T1', pmId: 'PM1', action: 'CANCELLED', detail: { reason: 'draft_discarded' } },
        { workspaceId: 'w1', taskId: 'T2', pmId: 'PM1', action: 'CANCELLED', detail: { reason: 'draft_discarded' } },
      ],
    });
    expect(tx.aiCourseLessonDraft.deleteMany).toHaveBeenCalledWith({ where: { draftId: 'D1', workspaceId: 'w1' } });
    expect(tx.aiCourseDraft.deleteMany).toHaveBeenCalledWith({ where: { id: 'D1', workspaceId: 'w1', status: { in: ['OUTLINING', 'WRITING'] } } });
    expect(tx.aiTask.delete).not.toHaveBeenCalled();
    expect(tx.aiTask.deleteMany).not.toHaveBeenCalled();
  });

  it('works for an OUTLINING draft with no open task', async () => {
    const { service, tx } = discardSetup({ id: 'D1', status: 'OUTLINING' });
    await service.discardDraft('w1', 'D1', 'PM1');
    expect(tx.aiTask.updateMany).not.toHaveBeenCalled();
    expect(tx.aiCourseDraft.deleteMany).toHaveBeenCalled();
  });

  it.each(['ASSEMBLING', 'WRITING_ASSESSMENT', 'DONE'])('answers 409 for a %s draft and deletes nothing', async (status) => {
    const { service, tx } = discardSetup({ id: 'D1', status });
    await expect(service.discardDraft('w1', 'D1', 'PM1')).rejects.toBeInstanceOf(ConflictException);
    expect(tx.aiCourseLessonDraft.deleteMany).not.toHaveBeenCalled();
    expect(tx.aiCourseDraft.deleteMany).not.toHaveBeenCalled();
    expect(tx.aiTask.updateMany).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown draft or one of another workspace', async () => {
    const { service, tx } = discardSetup(null);
    await expect(service.discardDraft('w1', 'nope', 'PM1')).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.aiCourseDraft.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'nope', workspaceId: 'w1' } }));
  });
});
