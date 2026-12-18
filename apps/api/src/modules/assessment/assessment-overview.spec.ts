import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import { AssessmentOverviewController } from './assessment-overview.controller.js';
import { AssessmentOverviewService, OVERVIEW_USER_CAP } from './assessment-overview.service.js';

const pm = { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' as const };
const at = new Date('2026-02-03T04:05:06Z');
const marks = (value: number) => ({ toNumber: () => value });

function version(userId: string, patch: Record<string, unknown> = {}) {
  return {
    id: `v-${userId}`, userId, version: 1, status: 'PENDING_CONFIGURATION', questionsGeneratedAt: null, startedAt: null,
    submittedAt: null, recommendationsGeneratedAt: null, marksObtained: null, totalMarks: null, level: null, durationMin: null,
    ...patch,
  };
}

function setup(users: { userId: string; name: string }[], versions: ReturnType<typeof version>[], tasks: { kind: string; targetId: string; status: string }[] = []) {
  const prisma = {
    user: { findMany: vi.fn().mockResolvedValue(users) },
    aiTask: { findMany: vi.fn().mockResolvedValue(tasks) },
    expertiseVersion: { findMany: vi.fn().mockResolvedValue(versions) },
  };
  return { prisma, service: new AssessmentOverviewService(prisma as never) };
}

describe('AssessmentOverviewController', () => {
  const overview = { overview: vi.fn() };
  const controller = new AssessmentOverviewController(overview as never);

  it('is behind the login guard and limited to PMs', () => {
    expect(Reflect.getMetadata('__guards__', AssessmentOverviewController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, AssessmentOverviewController)).toEqual(['PM']);
  });

  it('takes the PM from req.user and passes the query through', () => {
    void controller.read({ user: pm }, { stage: 'COMPLETE' });
    expect(overview.overview).toHaveBeenCalledWith(pm, { stage: 'COMPLETE' });
  });

  it('answers 401 without req.user', () => {
    expect(() => controller.read({}, {})).toThrow(UnauthorizedException);
  });
});

describe('AssessmentOverviewService', () => {
  it('filters by the workspace of the PM and skips archived trainees', async () => {
    const { prisma, service } = setup([], []);
    await service.overview(pm, {});
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: 'ws1', archivedAt: null },
      take: OVERVIEW_USER_CAP,
    }));
    expect(prisma.expertiseVersion.findMany).not.toHaveBeenCalled();
  });

  it('reads versions with one query for all trainees (no N+1)', async () => {
    const users = ['A', 'B', 'C'].map((id) => ({ userId: id, name: `User ${id}` }));
    const { prisma, service } = setup(users, [version('A'), version('B')]);
    await service.overview(pm, {});
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.expertiseVersion.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.expertiseVersion.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: 'ws1', userId: { in: ['A', 'B', 'C'] } },
      distinct: ['userId'],
    }));
  });

  it('maps one row per trainee, with NO_ASSESSMENT for a trainee without a version', async () => {
    const graded = version('B', {
      status: 'SUBMITTED', questionsGeneratedAt: at, startedAt: at, submittedAt: at, marksObtained: marks(16), totalMarks: 20,
      level: 'Intermediate', durationMin: 30, version: 2,
    });
    const { service } = setup([{ userId: 'A', name: 'Ann' }, { userId: 'B', name: 'Bob' }], [graded]);
    const result = await service.overview(pm, {});
    expect(result.items).toEqual([
      expect.objectContaining({ userId: 'A', stage: 'NO_ASSESSMENT', versionId: null, marksObtained: null }),
      {
        userId: 'B', name: 'Bob', versionId: 'v-B', version: 2, stage: 'GRADED_WAITING_FOR_SUGGESTIONS', taskState: 'PREPARING',
        questionsGeneratedAt: at.toISOString(), startedAt: at.toISOString(), submittedAt: at.toISOString(),
        marksObtained: 16, totalMarks: 20, level: 'Intermediate', durationMin: 30,
      },
    ]);
    expect(result).toMatchObject({ page: 1, pageSize: 25, total: 2, capped: false });
  });

  it('shows the state of the course suggestion task for a graded trainee, with one task query for the page', async () => {
    const graded = { status: 'SUBMITTED', questionsGeneratedAt: at, marksObtained: marks(16), totalMarks: 20 };
    const users = [{ userId: 'A', name: 'Ann' }, { userId: 'B', name: 'Bob' }, { userId: 'C', name: 'Cy' }];
    const { prisma, service } = setup(
      users,
      [version('A', graded), version('B', graded), version('C', { status: 'IN_PROGRESS', questionsGeneratedAt: at })],
      [
        { kind: 'COURSE_SUGGESTIONS', targetId: 'v-A', status: 'QUEUED' },
        { kind: 'COURSE_SUGGESTIONS', targetId: 'v-B', status: 'FAILED' },
        { kind: 'ASSESSMENT_GRADING', targetId: 'v-A', status: 'FAILED' },
      ],
    );
    const { items } = await service.overview(pm, {});
    expect(items.map(({ userId, taskState }) => [userId, taskState])).toEqual([['A', 'PREPARING'], ['B', 'WAITING_FOR_PM'], ['C', null]]);
    expect(prisma.aiTask.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.aiTask.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ workspaceId: 'ws1', targetId: { in: ['v-A', 'v-B'] } }),
    }));
  });

  it('asks for no task at all when no row on the page waits for one', async () => {
    const { prisma, service } = setup([{ userId: 'A', name: 'Ann' }], [version('A', { status: 'IN_PROGRESS', questionsGeneratedAt: at })]);
    await service.overview(pm, {});
    expect(prisma.aiTask.findMany).not.toHaveBeenCalled();
  });

  it('filters by stage and counts only the matches', async () => {
    const users = [{ userId: 'A', name: 'Ann' }, { userId: 'B', name: 'Bob' }];
    const { service } = setup(users, [version('A'), version('B', { status: 'IN_PROGRESS', questionsGeneratedAt: at })]);
    const result = await service.overview(pm, { stage: 'IN_PROGRESS' });
    expect(result.items.map(({ userId }) => userId)).toEqual(['B']);
    expect(result.total).toBe(1);
  });

  it('pages the rows', async () => {
    const users = Array.from({ length: 5 }, (_, i) => ({ userId: `U${i}`, name: `User ${i}` }));
    const { service } = setup(users, []);
    const second = await service.overview(pm, { page: '2', pageSize: '2' });
    expect(second.items.map(({ userId }) => userId)).toEqual(['U2', 'U3']);
    expect(second).toMatchObject({ page: 2, pageSize: 2, total: 5 });
  });

  it('searches the name inside the workspace query', async () => {
    const { prisma, service } = setup([], []);
    await service.overview(pm, { search: '  ann ' });
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: 'ws1', archivedAt: null, name: { contains: 'ann', mode: 'insensitive' } },
    }));
  });

  it('says capped when the server read the most trainees it reads', async () => {
    const users = Array.from({ length: OVERVIEW_USER_CAP }, (_, i) => ({ userId: `U${i}`, name: `User ${i}` }));
    const { service } = setup(users, []);
    expect((await service.overview(pm, {})).capped).toBe(true);
  });

  it.each([
    { stage: 'DONE' },
    { page: '0' },
    { page: 'x' },
    { pageSize: '101' },
    { search: 'x'.repeat(101) },
  ])('refuses a bad query %j', async (query) => {
    const { service } = setup([], []);
    await expect(service.overview(pm, query)).rejects.toBeInstanceOf(BadRequestException);
  });
});
