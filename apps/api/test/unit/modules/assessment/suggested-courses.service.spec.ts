import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { SuggestedCoursesController } from '../../../../src/modules/assessment/suggested-courses.controller.js';
import { SuggestedCoursesService } from '../../../../src/modules/assessment/suggested-courses.service.js';

const pm = { sub: 'PM001', sid: 's1', workspaceId: 'w1', role: 'PM' as const };
const rec = (id: string, userId: string, proposedTitle = 'React Basics', status = 'SUGGESTED') => ({
  id,
  status,
  userId,
  proposedTitle,
  proposedSkill: 'React',
  priority: 'HIGH' as const,
  user: { name: `Name ${userId}` },
});

function setup() {
  const tx = { recommendation: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) } };
  const prisma = {
    recommendation: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const courses = {
    findByNormalizedTitles: vi.fn().mockResolvedValue(new Map()),
    assignedUserIds: vi.fn().mockResolvedValue(new Map()),
    assignCourse: vi.fn().mockResolvedValue({}),
  };
  const drafts = { openDraftsByKeys: vi.fn().mockResolvedValue(new Map()) };
  const service = new SuggestedCoursesService(prisma as never, courses as never, drafts as never);
  return { service, prisma, courses, drafts, tx };
}

describe('SuggestedCoursesService.list', () => {
  it('reads only SUGGESTED recommendations of active trainees in the PM workspace', async () => {
    const { service, prisma } = setup();
    await service.list(pm);
    expect(prisma.recommendation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workspaceId: 'w1', status: 'SUGGESTED', user: { workspaceId: 'w1', archivedAt: null } }),
      }),
    );
  });

  it('answers an empty list without asking the course module', async () => {
    const { service, courses } = setup();
    expect(await service.list(pm)).toEqual({ items: [] });
    expect(courses.findByNormalizedTitles).not.toHaveBeenCalled();
  });

  it('combines recommendations, courses, drafts and assignments', async () => {
    const { service, prisma, courses } = setup();
    prisma.recommendation.findMany.mockResolvedValue([rec('r1', 'U1'), rec('r2', 'U2', ' react  basics')]);
    courses.findByNormalizedTitles.mockResolvedValue(new Map([['react basics', { id: 'c1', title: 'React Basics', finalAssessmentDurationMin: 20 }]]));
    courses.assignedUserIds.mockResolvedValue(new Map([['c1', new Set(['U1'])]]));
    const { items } = await service.list(pm);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ state: 'READY', courseId: 'c1', priority: 'HIGH' });
  });

  it('leaves out a trainee who already has the matching course (assigned from the course card), and the item when nobody is left', async () => {
    const { service, prisma, courses } = setup();
    prisma.recommendation.findMany.mockResolvedValue([rec('r1', 'U1'), rec('r2', 'U2')]);
    courses.findByNormalizedTitles.mockResolvedValue(new Map([['react basics', { id: 'c1', title: 'React Basics', finalAssessmentDurationMin: 20 }]]));
    courses.assignedUserIds.mockResolvedValue(new Map([['c1', new Set(['U1'])]]));
    const { items } = await service.list(pm);
    expect(items[0]?.trainees).toEqual([{ userId: 'U2', name: 'Name U2', assigned: false }]);
    courses.assignedUserIds.mockResolvedValue(new Map([['c1', new Set(['U1', 'U2'])]]));
    expect((await service.list(pm)).items).toEqual([]);
  });
});

describe('SuggestedCoursesService.assign', () => {
  const found = (written = true) => new Map([['react basics', { id: 'c1', title: 'React Basics', finalAssessmentDurationMin: written ? 20 : null }]]);

  it('assigns inside one transaction, passes the transaction on, and approves the matching suggestions', async () => {
    const { service, prisma, courses, tx } = setup();
    prisma.recommendation.findMany.mockResolvedValue([rec('r1', 'U1'), rec('r2', 'U2')]);
    courses.findByNormalizedTitles.mockResolvedValue(found());
    courses.assignedUserIds.mockResolvedValue(new Map([['c1', new Set()]]));
    const result = await service.assign(pm, { courseId: 'c1', userIds: ['U1', 'U2'], dueDate: '2099-01-31' });
    expect(result).toEqual({ assigned: 2, skipped: 0 });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(courses.assignCourse).toHaveBeenCalledWith('w1', 'c1', 'U1', 'PM001', '2099-01-31', tx);
    expect(courses.assignCourse).toHaveBeenCalledWith('w1', 'c1', 'U2', 'PM001', '2099-01-31', tx);
    expect(tx.recommendation.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['r1', 'r2'] }, workspaceId: 'w1', status: 'SUGGESTED' },
      data: expect.objectContaining({ courseId: 'c1', status: 'APPROVED', approvedById: 'PM001', approvedAt: expect.any(Date) }),
    });
  });

  it('is idempotent: trainees who already have the course are skipped and not assigned again', async () => {
    const { service, prisma, courses, tx } = setup();
    prisma.recommendation.findMany.mockResolvedValue([rec('r1', 'U1', 'React Basics', 'APPROVED'), rec('r2', 'U2')]);
    courses.findByNormalizedTitles.mockResolvedValue(found());
    courses.assignedUserIds.mockResolvedValue(new Map([['c1', new Set(['U1'])]]));
    const result = await service.assign(pm, { courseId: 'c1', userIds: ['U1', 'U2'] });
    expect(result).toEqual({ assigned: 1, skipped: 1 });
    expect(tx.recommendation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: { in: ['r2'] } }) }));
    expect(courses.assignCourse).toHaveBeenCalledTimes(1);
    expect(courses.assignCourse).toHaveBeenCalledWith('w1', 'c1', 'U2', 'PM001', undefined, expect.anything());
  });

  it('answers 400 when a user is not a suggestion recipient for this course', async () => {
    const { service, prisma, courses } = setup();
    prisma.recommendation.findMany.mockResolvedValue([rec('r1', 'U1')]);
    courses.findByNormalizedTitles.mockResolvedValue(found());
    await expect(service.assign(pm, { courseId: 'c1', userIds: ['U1', 'U9'] })).rejects.toBeInstanceOf(BadRequestException);
    expect(courses.assignCourse).not.toHaveBeenCalled();
  });

  it('answers 400 when the user has a suggestion with a different title', async () => {
    const { service, prisma, courses } = setup();
    prisma.recommendation.findMany.mockResolvedValue([rec('r1', 'U1', 'Docker')]);
    courses.findByNormalizedTitles.mockResolvedValue(new Map([['docker', { id: 'c2', title: 'Docker', finalAssessmentDurationMin: 20 }]]));
    await expect(service.assign(pm, { courseId: 'c1', userIds: ['U1'] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not count archived trainees or other workspaces: the recommendation query filters them out', async () => {
    const { service, prisma } = setup();
    await expect(service.assign(pm, { courseId: 'c1', userIds: ['ARCHIVED'] })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.recommendation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workspaceId: 'w1', userId: { in: ['ARCHIVED'] }, user: { workspaceId: 'w1', archivedAt: null } }),
      }),
    );
  });

  it('answers 409 and assigns nothing when the final assessment is not written', async () => {
    const { service, prisma, courses } = setup();
    prisma.recommendation.findMany.mockResolvedValue([rec('r1', 'U1')]);
    courses.findByNormalizedTitles.mockResolvedValue(found(false));
    await expect(service.assign(pm, { courseId: 'c1', userIds: ['U1'] })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(courses.assignCourse).not.toHaveBeenCalled();
  });
});

describe('SuggestedCoursesController', () => {
  it('is behind the login guard and limited to PMs', () => {
    expect(Reflect.getMetadata('__guards__', SuggestedCoursesController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, SuggestedCoursesController)).toEqual(['PM']);
  });

  it('takes the PM from req.user only', async () => {
    const service = { list: vi.fn(), assign: vi.fn() };
    const controller = new SuggestedCoursesController(service as never);
    await controller.list({ user: pm });
    await controller.assign({ user: pm }, { courseId: 'c1', userIds: ['U1'] });
    expect(service.list).toHaveBeenCalledWith(pm);
    expect(service.assign).toHaveBeenCalledWith(pm, { courseId: 'c1', userIds: ['U1'] });
    expect(() => controller.list({})).toThrow();
  });
});

describe('SuggestedCoursesService.dismiss', () => {
  it('turns every SUGGESTED row of the normalized title in this workspace into DISMISSED, and only those', async () => {
    const { service, prisma } = setup();
    prisma.recommendation.findMany.mockResolvedValue([rec('r1', 'U1', 'React  Basics'), rec('r2', 'U2', ' react basics'), rec('r3', 'U3', 'Other')]);
    prisma.recommendation.updateMany.mockResolvedValue({ count: 2 });
    await expect(service.dismiss(pm, 'react basics')).resolves.toEqual({ dismissed: 2 });
    expect(prisma.recommendation.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ workspaceId: 'w1', status: 'SUGGESTED' }) }));
    expect(prisma.recommendation.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['r1', 'r2'] }, workspaceId: 'w1', status: 'SUGGESTED' },
      data: { status: 'DISMISSED' },
    });
  });

  it('is a 404 for a title that is not on the board (and for an empty key), and writes nothing', async () => {
    const { service, prisma } = setup();
    prisma.recommendation.findMany.mockResolvedValue([rec('r1', 'U1', 'React Basics')]);
    await expect(service.dismiss(pm, 'unknown')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.dismiss(pm, '')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.recommendation.updateMany).not.toHaveBeenCalled();
  });

  it('is a 409 while a draft of the title is open, and writes nothing', async () => {
    const { service, prisma, drafts } = setup();
    prisma.recommendation.findMany.mockResolvedValue([rec('r1', 'U1', 'React Basics')]);
    drafts.openDraftsByKeys.mockResolvedValue(new Map([['react basics', { draftId: 'd1' }]]));
    await expect(service.dismiss(pm, 'react basics')).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.recommendation.updateMany).not.toHaveBeenCalled();
  });

  it('is PM only', () => {
    expect(Reflect.getMetadata(ROLES_KEY, SuggestedCoursesController)).toEqual(['PM']);
  });
});
