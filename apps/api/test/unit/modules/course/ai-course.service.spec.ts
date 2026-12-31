import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGENT_WAIT_MS } from '../../../../src/modules/ai-tasks/ai-task.service.js';
import { AiCourseService } from '../../../../src/modules/course/ai-course.service.js';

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
      aiCourseLessonDraft: { groupBy: vi.fn().mockResolvedValue([]), findMany: vi.fn().mockResolvedValue([]) },
      aiTask: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const assemble = vi.fn();
    const youtube = { findBestVideos: vi.fn(), getByUrls: vi.fn() };
    const service = new AiCourseService(new ConfigService({}), prisma as never, {} as never, {} as never, youtube as never, {} as never, {} as never);
    (service as unknown as { assemble: unknown }).assemble = assemble;
    return { service, prisma, assemble, youtube };
  }
  const row = (id: string, status: string, at: string) => ({
    id, title: `Course ${id}`, status, createdAt: new Date(at), moduleCount: 2, lessonsPerModule: 2, courseId: null,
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
      { draftId: 'd2', title: 'Course d2', status: 'WRITING', createdAt: '2026-12-02T10:00:00.000Z', lessonsReady: 3, lessonsTotal: 4, waitingLong: false },
      { draftId: 'd1', title: 'Course d1', status: 'OUTLINING', createdAt: '2026-12-01T10:00:00.000Z', lessonsReady: 0, lessonsTotal: 4, waitingLong: false },
    ]);
    expect(prisma.aiCourseLessonDraft.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.aiCourseLessonDraft.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'w1', draftId: { in: ['d2', 'd1'] }, status: 'READY' } }),
    );
  });

  describe('waitingLong in the list (the first answer is already right)', () => {
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

    it('is true for a draft whose outline task has waited more than 10 minutes, and false for a fresh one', async () => {
      const { service, prisma } = listSetup();
      prisma.aiCourseDraft.findMany.mockResolvedValue([row('d2', 'OUTLINING', '2026-12-02T10:00:00Z'), row('d1', 'OUTLINING', '2026-12-01T10:00:00Z')]);
      prisma.aiTask.findMany.mockResolvedValue([{ targetId: 'd1', status: 'QUEUED', updatedAt: minutesAgo(11) }]);
      const items = await service.listOpenDrafts('w1');
      expect(items.map((i) => [i.draftId, i.waitingLong])).toEqual([['d2', false], ['d1', true]]);
    });

    it('asks for queued and claimed tasks of the outline, the lessons and the final assessment, older than the wait limit, in one query', async () => {
      const { service, prisma } = listSetup();
      prisma.aiCourseDraft.findMany.mockResolvedValue([{ ...row('d1', 'WRITING_ASSESSMENT', '2026-12-01T10:00:00Z'), courseId: 'c1' }]);
      prisma.aiCourseLessonDraft.findMany.mockResolvedValue([{ id: 'l1', draftId: 'd1' }]);
      prisma.aiTask.findMany.mockResolvedValue([{ targetId: 'c1', status: 'CLAIMED', updatedAt: minutesAgo(12) }]);
      const items = await service.listOpenDrafts('w1');
      expect(items[0]?.waitingLong).toBe(true);
      expect(prisma.aiTask.findMany).toHaveBeenCalledTimes(1);
      const where = prisma.aiTask.findMany.mock.calls[0]?.[0].where;
      expect(where).toMatchObject({
        workspaceId: 'w1',
        kind: { in: ['COURSE_OUTLINE', 'COURSE_LESSON', 'COURSE_ASSESSMENT'] },
        status: { in: ['QUEUED', 'CLAIMED'] },
      });
      expect([...where.targetId.in].sort((a, b) => a.localeCompare(b))).toEqual(['c1', 'd1', 'l1']);
      expect(where.updatedAt.lt.getTime()).toBeLessThanOrEqual(Date.now() - AGENT_WAIT_MS);
    });

    it('is false for a task of an other draft or one that is not silent long enough', async () => {
      const { service, prisma } = listSetup();
      prisma.aiCourseDraft.findMany.mockResolvedValue([row('d1', 'WRITING', '2026-12-01T10:00:00Z')]);
      prisma.aiTask.findMany.mockResolvedValue([
        { targetId: 'unknown', status: 'QUEUED', updatedAt: minutesAgo(30) },
        { targetId: 'd1', status: 'CLAIMED', updatedAt: minutesAgo(9) },
      ]);
      expect((await service.listOpenDrafts('w1'))[0]?.waitingLong).toBe(false);
    });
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

describe('AiCourseService.getDraft waitingLong', () => {
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

  function draftSetup(tasks: { targetId: string; status: string; updatedAt: Date }[]) {
    const draft = { id: 'd1', status: 'WRITING', moduleCount: 2, lessonsPerModule: 2, courseId: null };
    const prisma = {
      aiCourseDraft: { findFirst: vi.fn().mockResolvedValue(draft) },
      aiCourseLessonDraft: { findMany: vi.fn().mockResolvedValue([{ id: 'l1', draftId: 'd1', status: 'QUEUED' }]) },
      aiTask: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue(tasks) },
    };
    const service = new AiCourseService(new ConfigService({}), prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    return { service, prisma };
  }

  it('is true for a CLAIMED lesson task that has been silent longer than AGENT_WAIT_MS (a dead agent still holds the claim)', async () => {
    const { service } = draftSetup([{ targetId: 'l1', status: 'CLAIMED', updatedAt: minutesAgo(11) }]);
    expect(await service.getDraft('w1', 'd1')).toMatchObject({ waitingLong: true });
  });

  it('is true for a QUEUED task past the limit, as before', async () => {
    const { service } = draftSetup([{ targetId: 'd1', status: 'QUEUED', updatedAt: minutesAgo(11) }]);
    expect(await service.getDraft('w1', 'd1')).toMatchObject({ waitingLong: true });
  });

  it('is false when no task is silent', async () => {
    const { service } = draftSetup([]);
    expect(await service.getDraft('w1', 'd1')).toMatchObject({ waitingLong: false });
  });
});
