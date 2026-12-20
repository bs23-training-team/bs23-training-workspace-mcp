import { applyCleanup, planCleanup } from './cleanup-cancelled-course-tasks.js';

function fake(over: { tasks?: unknown[]; drafts?: unknown[]; lessons?: unknown[]; events?: number; assessments?: number } = {}) {
  const aiTask = {
    findMany: vi.fn().mockResolvedValue(over.tasks ?? []),
    count: vi.fn().mockResolvedValue(over.assessments ?? 0),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  };
  const aiTaskEvent = { count: vi.fn().mockResolvedValue(over.events ?? 0), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) };
  const aiCourseDraft = { findMany: vi.fn().mockResolvedValue(over.drafts ?? []) };
  const aiCourseLessonDraft = { findMany: vi.fn().mockResolvedValue(over.lessons ?? []) };
  const prisma = { aiTask, aiTaskEvent, aiCourseDraft, aiCourseLessonDraft, $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)) };
  return { prisma, ...prisma };
}

describe('planCleanup', () => {
  it('lists the cancelled outline and lesson tasks whose draft is gone, and keeps the ones whose draft is still there', async () => {
    const { prisma } = fake({
      tasks: [
        { id: 'T1', kind: 'COURSE_OUTLINE', targetId: 'D1' },
        { id: 'T2', kind: 'COURSE_OUTLINE', targetId: 'D2' },
        { id: 'T3', kind: 'COURSE_LESSON', targetId: 'L1' },
        { id: 'T4', kind: 'COURSE_LESSON', targetId: 'L2' },
      ],
      drafts: [{ id: 'D2' }],
      lessons: [{ id: 'L2' }],
      events: 5,
      assessments: 2,
    });
    const plan = await planCleanup(prisma as never);
    expect(plan.tasks).toEqual([{ id: 'T1', kind: 'COURSE_OUTLINE' }, { id: 'T3', kind: 'COURSE_LESSON' }]);
    expect(plan.events).toBe(5);
    expect(plan.keptAssessmentTasks).toBe(2);
  });

  it('only reads: it never deletes', async () => {
    const f = fake({ tasks: [{ id: 'T1', kind: 'COURSE_OUTLINE', targetId: 'D1' }] });
    await planCleanup(f.prisma as never);
    expect(f.aiTask.deleteMany).not.toHaveBeenCalled();
    expect(f.aiTaskEvent.deleteMany).not.toHaveBeenCalled();
  });

  it('asks only for CANCELLED tasks of the two draft kinds', async () => {
    const f = fake();
    await planCleanup(f.prisma as never);
    expect(f.aiTask.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'CANCELLED', kind: { in: ['COURSE_OUTLINE', 'COURSE_LESSON'] } } }));
  });
});

describe('applyCleanup', () => {
  it('deletes events then tasks, only for tasks that are still CANCELLED', async () => {
    const f = fake();
    f.aiTask.findMany.mockResolvedValue([{ id: 'T1' }]);
    f.aiTaskEvent.deleteMany.mockResolvedValue({ count: 3 });
    f.aiTask.deleteMany.mockResolvedValue({ count: 1 });
    const done = await applyCleanup(f.prisma as never, { tasks: [{ id: 'T1', kind: 'COURSE_OUTLINE' }, { id: 'T2', kind: 'COURSE_OUTLINE' }], events: 3, keptAssessmentTasks: 0 });
    expect(done).toEqual({ tasks: 1, events: 3 });
    expect(f.aiTask.findMany).toHaveBeenCalledWith({ where: { id: { in: ['T1', 'T2'] }, status: 'CANCELLED' }, select: { id: true } });
    expect(f.aiTaskEvent.deleteMany).toHaveBeenCalledWith({ where: { taskId: { in: ['T1'] } } });
    expect(f.aiTaskEvent.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(f.aiTask.deleteMany.mock.invocationCallOrder[0]!);
  });

  it('does nothing for an empty plan', async () => {
    const f = fake();
    expect(await applyCleanup(f.prisma as never, { tasks: [], events: 0, keptAssessmentTasks: 4 })).toEqual({ tasks: 0, events: 0 });
    expect(f.prisma.$transaction).not.toHaveBeenCalled();
  });
});
