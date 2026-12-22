import { CourseAssessmentService } from './course-assessment.service.js';
import { validAssessmentResult } from './course-assessment.fixture.js';

const questions = validAssessmentResult(['Git basics', 'Branching']).questions;

type Options = {
  assignment?: unknown;
  lessons?: number;
  done?: number;
  existing?: unknown;
  course?: unknown;
  stuckTask?: unknown;
  user?: unknown;
  created?: number;
};

function setup(options: Options = {}) {
  const has = <K extends keyof Options>(key: K, fallback: Options[K]) => (key in options ? options[key] : fallback);
  const course = has('course', {
    title: 'Git for Beginners',
    finalAssessment: questions,
    finalAssessmentDurationMin: 48,
    modules: [{ title: 'Git basics' }, { title: 'Branching' }],
  });
  const tx = {
    courseAssignment: { findFirst: vi.fn().mockResolvedValue(has('assignment', { assignedById: 'PM-1', assignedAt: new Date('2026-12-01T10:00:00Z') })) },
    lessonContent: { count: vi.fn().mockResolvedValue(options.lessons ?? 3) },
    lessonProgress: { count: vi.fn().mockResolvedValue(options.done ?? 3) },
    finalAssessment: {
      findFirst: vi.fn().mockResolvedValue(has('existing', null)),
      createMany: vi.fn().mockResolvedValue({ count: options.created ?? 1 }),
    },
    course: { findFirst: vi.fn().mockResolvedValue(course) },
    user: { findFirst: vi.fn().mockResolvedValue(has('user', { name: 'Rina', archivedAt: null })) },
    aiTask: { findFirst: vi.fn().mockResolvedValue(has('stuckTask', null)) },
  };
  const prisma = { ...tx, courseAssignment: { ...tx.courseAssignment, findMany: vi.fn() }, $transaction: vi.fn(async (work: (t: unknown) => unknown) => work(tx)) };
  const aiTasks = { enqueue: vi.fn().mockResolvedValue({ created: true }) };
  const notifications = { notifyUser: vi.fn(), notifyAllPms: vi.fn() };
  const service = new CourseAssessmentService(prisma as never, aiTasks as never, notifications as never);
  return { service, tx, prisma, aiTasks, notifications };
}

const ensure = (s: ReturnType<typeof setup>) => s.service.ensureForLearner(s.tx as never, 'W1', 'U1', 'C1');

describe('CourseAssessmentService.ensureForLearner', () => {
  it('creates it when every lesson is done and the course has its set, and tells the learner and every PM', async () => {
    const s = setup();
    expect(await ensure(s)).toBe('CREATED');
    const { data } = s.tx.finalAssessment.createMany.mock.calls[0]![0];
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      workspaceId: 'W1', userId: 'U1', courseId: 'C1', createdById: 'PM-1', period: 'COURSE', durationMin: 48,
    });
    expect(data[0].questions).toHaveLength(12);
    expect(data[0].setup).toMatchObject({ topics: ['Git basics', 'Branching'], durationMin: 48 });
    expect(data[0].setup.topicExperience).toContain('no sprint tasks');
    expect(s.tx.finalAssessment.createMany.mock.calls[0]![0].skipDuplicates).toBe(true);
    expect(data[0].periodEnd >= data[0].periodStart).toBe(true);
    expect(s.notifications.notifyUser).toHaveBeenCalledWith(s.tx, expect.objectContaining({ userId: 'U1', link: '/trainee/final-assessment' }));
    expect(s.notifications.notifyAllPms).toHaveBeenCalledWith(s.tx, expect.objectContaining({ workspaceId: 'W1', link: '/pm/final-assessment' }));
    expect(s.aiTasks.enqueue).not.toHaveBeenCalled();
  });

  it('queues COURSE_ASSESSMENT and creates nothing when the course has no set yet', async () => {
    const s = setup({ course: { title: 'Git', finalAssessment: null, finalAssessmentDurationMin: null, modules: [] } });
    expect(await ensure(s)).toBe('PREPARING');
    expect(s.aiTasks.enqueue).toHaveBeenCalledWith('W1', 'COURSE_ASSESSMENT', 'C1', s.tx, undefined);
    expect(s.tx.finalAssessment.createMany).not.toHaveBeenCalled();
    expect(s.notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('does not queue it again when the last task failed or was cancelled: that is the PM to retry', async () => {
    const s = setup({ course: { title: 'Git', finalAssessment: null, finalAssessmentDurationMin: null, modules: [] }, stuckTask: { id: 'T1' } });
    expect(await ensure(s)).toBe('PREPARING');
    expect(s.aiTasks.enqueue).not.toHaveBeenCalled();
  });

  it('does nothing while a lesson is still open', async () => {
    const s = setup({ done: 2 });
    expect(await ensure(s)).toBe('NOT_COMPLETE');
    expect(s.tx.finalAssessment.createMany).not.toHaveBeenCalled();
    expect(s.aiTasks.enqueue).not.toHaveBeenCalled();
  });

  it('does nothing for a course without lessons', async () => {
    const s = setup({ lessons: 0, done: 0 });
    expect(await ensure(s)).toBe('NOT_COMPLETE');
  });

  it('does nothing for a learner who is not assigned the course', async () => {
    const s = setup({ assignment: null });
    expect(await ensure(s)).toBe('NOT_ASSIGNED');
    expect(s.tx.lessonContent.count).not.toHaveBeenCalled();
  });

  it('does nothing when the learner already has one for the course', async () => {
    const s = setup({ existing: { id: 'FA1' } });
    expect(await ensure(s)).toBe('EXISTS');
    expect(s.tx.finalAssessment.createMany).not.toHaveBeenCalled();
    expect(s.aiTasks.enqueue).not.toHaveBeenCalled();
  });

  it('a racing path that lost the unique index creates and notifies nothing', async () => {
    const s = setup({ created: 0 });
    expect(await ensure(s)).toBe('EXISTS');
    expect(s.notifications.notifyUser).not.toHaveBeenCalled();
    expect(s.notifications.notifyAllPms).not.toHaveBeenCalled();
  });

  it('leaves an archived learner alone', async () => {
    const s = setup({ user: { name: 'Rina', archivedAt: new Date() } });
    expect(await ensure(s)).toBe('NOT_ASSIGNED');
    expect(s.tx.finalAssessment.createMany).not.toHaveBeenCalled();
  });

  it('reads every table inside the workspace', async () => {
    const s = setup();
    await ensure(s);
    expect(s.tx.finalAssessment.findFirst.mock.calls[0]![0].where).toEqual({ workspaceId: 'W1', userId: 'U1', courseId: 'C1' });
    expect(s.tx.courseAssignment.findFirst.mock.calls[0]![0].where).toMatchObject({ workspaceId: 'W1', userId: 'U1', courseId: 'C1' });
    expect(s.tx.course.findFirst.mock.calls[0]![0].where).toEqual({ id: 'C1', workspaceId: 'W1' });
    expect(s.tx.user.findFirst.mock.calls[0]![0].where).toMatchObject({ workspaceId: 'W1', userId: 'U1' });
  });
});

describe('CourseAssessmentService.createForWaitingLearners', () => {
  it('tries every learner of the course in its own transaction and keeps going after a failure', async () => {
    const s = setup();
    s.prisma.courseAssignment.findMany.mockResolvedValue([{ userId: 'U1' }, { userId: 'U2' }, { userId: 'U3' }]);
    s.tx.user.findFirst.mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ name: 'Rina', archivedAt: null });
    expect(await s.service.createForWaitingLearners('W1', 'C1')).toBe(2);
    expect(s.prisma.$transaction).toHaveBeenCalledTimes(3);
    expect(s.prisma.courseAssignment.findMany.mock.calls[0]![0].where).toEqual({ workspaceId: 'W1', courseId: 'C1' });
  });
});

describe('CourseAssessmentService.viewsFor', () => {
  const rows = (list: unknown[]) => {
    const s = setup({ existing: { id: 'FA1' } });
    (s.prisma as any).finalAssessment.findMany = vi.fn().mockResolvedValue(list);
    // The batched completion query: lesson and progress counts come from the same mocks the per-course counts use.
    (s.prisma as any).$queryRaw = vi.fn(async (_sql: unknown, ...values: unknown[]) => {
      const ids = values.find(Array.isArray) as string[];
      const total = await s.tx.lessonContent.count();
      const done = await s.tx.lessonProgress.count();
      return ids.map((courseId) => ({ courseId, total: BigInt(total), done: BigInt(done) }));
    });
    return s;
  };

  it('is LOCKED while a lesson is open and nothing exists', async () => {
    const s = rows([]);
    s.tx.lessonProgress.count.mockResolvedValue(1);
    expect((await s.service.viewsFor('W1', 'U1', ['C1'])).get('C1')).toEqual({ state: 'LOCKED', assessmentId: null, score: null });
  });

  it('gives the missing one to a learner who finished before, then shows READY', async () => {
    const s = rows([]);
    s.tx.finalAssessment.findFirst.mockResolvedValue(null);
    (s.prisma as any).finalAssessment.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'FA9', courseId: 'C1', status: 'ASSIGNED', report: null }]);
    const view = (await s.service.viewsFor('W1', 'U1', ['C1'])).get('C1');
    expect(s.tx.finalAssessment.createMany).toHaveBeenCalledTimes(1);
    expect(view).toEqual({ state: 'READY', assessmentId: 'FA9', score: null });
  });

  it('is PREPARING while the questions are being written', async () => {
    const s = rows([]);
    s.tx.finalAssessment.findFirst.mockResolvedValue(null);
    s.tx.course.findFirst.mockResolvedValue({ title: 'Git', finalAssessment: null, finalAssessmentDurationMin: null, modules: [] });
    expect((await s.service.viewsFor('W1', 'U1', ['C1'])).get('C1')).toEqual({ state: 'PREPARING', assessmentId: null, score: null });
  });

  it.each([
    ['ASSIGNED', null, 'READY', null],
    ['IN_PROGRESS', null, 'IN_PROGRESS', null],
    ['SUBMITTED', null, 'SUBMITTED', null],
    ['SUBMITTED', { score: 64 }, 'REPORTED', 64],
  ])('shows %s with report %j as %s', async (status, report, state, score) => {
    const s = rows([{ id: 'FA1', courseId: 'C1', status, report }]);
    expect((await s.service.viewsFor('W1', 'U1', ['C1'])).get('C1')).toEqual({ state, assessmentId: 'FA1', score });
  });

  it('reads completion with one query and the assessments with one, for 1 course and for 5 (same count)', async () => {
    const run = async (ids: string[]) => {
      const s = setup({ existing: { id: 'FA1' } });
      (s.prisma as any).finalAssessment.findMany = vi.fn().mockResolvedValue([{ id: 'FA1', courseId: 'C1', status: 'ASSIGNED', report: null }]);
      // Every course has an open lesson, so nothing is created (the normal path).
      (s.prisma as any).$queryRaw = vi.fn(async (_sql: unknown, ...values: unknown[]) =>
        (values.find(Array.isArray) as string[]).map((courseId) => ({ courseId, total: 3n, done: 1n })),
      );
      await s.service.viewsFor('W1', 'U1', ids);
      return {
        completionQueries: (s.prisma as any).$queryRaw.mock.calls.length,
        assessmentReads: (s.prisma as any).finalAssessment.findMany.mock.calls.length,
        perCourseCounts: s.tx.lessonContent.count.mock.calls.length + s.tx.lessonProgress.count.mock.calls.length,
        transactions: s.prisma.$transaction.mock.calls.length,
      };
    };
    const one = await run(['C1']);
    const five = await run(['C1', 'C2', 'C3', 'C4', 'C5']);
    expect(one).toEqual({ completionQueries: 1, assessmentReads: 1, perCourseCounts: 0, transactions: 0 });
    expect(five).toEqual(one);
  });
});

describe('CourseAssessmentService.requestForNewCourse', () => {
  it('queues the task once for a course with a lesson and no set', async () => {
    const s = setup();
    s.tx.course.findFirst.mockResolvedValue({ finalAssessmentDurationMin: null });
    await s.service.requestForNewCourse('W1', 'C1', 'PM1');
    expect(s.aiTasks.enqueue).toHaveBeenCalledTimes(1);
    expect(s.aiTasks.enqueue).toHaveBeenCalledWith('W1', 'COURSE_ASSESSMENT', 'C1', s.tx, 'PM1');
    expect(s.tx.course.findFirst.mock.calls[0]![0].where).toEqual({ id: 'C1', workspaceId: 'W1' });
  });

  it('does nothing without a lesson, when the set exists, or for a course of another workspace', async () => {
    const none = setup({ lessons: 0 });
    none.tx.course.findFirst.mockResolvedValue({ finalAssessmentDurationMin: null });
    await none.service.requestForNewCourse('W1', 'C1');
    const has = setup();
    has.tx.course.findFirst.mockResolvedValue({ finalAssessmentDurationMin: 48 });
    await has.service.requestForNewCourse('W1', 'C1');
    const other = setup();
    other.tx.course.findFirst.mockResolvedValue(null);
    await other.service.requestForNewCourse('W9', 'C1');
    for (const s of [none, has, other]) expect(s.aiTasks.enqueue).not.toHaveBeenCalled();
  });
});

describe('CourseAssessmentService.stateForPm', () => {
  const withTasks = (course: unknown, statuses: string[]) => {
    const s = setup();
    s.tx.course.findFirst.mockResolvedValue(course);
    (s.prisma as any).aiTask = { findMany: vi.fn().mockResolvedValue(statuses.map((status) => ({ status }))) };
    return s;
  };

  it('is READY with only the counts once the set is saved', async () => {
    const s = withTasks({ finalAssessment: questions, finalAssessmentDurationMin: 48 }, ['DONE']);
    const state = await s.service.stateForPm('W1', 'C1');
    expect(state).toEqual({ state: 'READY', questionCount: 12, durationMin: 48 });
    expect(JSON.stringify(state)).not.toContain('Multiple choice');
  });

  it.each([
    [['QUEUED'], 'WRITING'],
    [['CLAIMED', 'FAILED'], 'WRITING'],
    [['FAILED'], 'FAILED'],
    [['CANCELLED'], 'FAILED'],
    [['DONE'], 'NONE'],
    [[], 'NONE'],
  ])('with tasks %j and no set it is %s', async (statuses, expected) => {
    const s = withTasks({ finalAssessment: null, finalAssessmentDurationMin: null }, statuses);
    expect((await s.service.stateForPm('W1', 'C1'))?.state).toBe(expected);
  });

  it('is null for a course of another workspace', async () => {
    expect(await withTasks(null, []).service.stateForPm('W9', 'C1')).toBeNull();
  });
});

describe('CourseAssessmentService.lessonsCompleteFor', () => {
  const askWith = async (rows: { courseId: string; total: bigint; done: bigint }[], ids: string[]) => {
    const s = setup();
    (s.prisma as any).$queryRaw = vi.fn().mockResolvedValue(rows);
    return s.service.lessonsCompleteFor(s.prisma as never, 'W1', 'U1', ids);
  };

  it('answers every asked course; a course without lessons (no row) or with open lessons is not complete', async () => {
    const result = await askWith(
      [
        { courseId: 'C2', total: 3n, done: 3n },
        { courseId: 'C3', total: 3n, done: 2n },
        { courseId: 'C4', total: 0n, done: 0n },
      ],
      ['C1', 'C2', 'C3', 'C4'],
    );
    expect(Object.fromEntries(result)).toEqual({ C1: false, C2: true, C3: false, C4: false });
  });

  it('does not query for an empty list', async () => {
    const s = setup();
    (s.prisma as any).$queryRaw = vi.fn();
    expect((await s.service.lessonsCompleteFor(s.prisma as never, 'W1', 'U1', [])).size).toBe(0);
    expect((s.prisma as any).$queryRaw).not.toHaveBeenCalled();
  });
});
