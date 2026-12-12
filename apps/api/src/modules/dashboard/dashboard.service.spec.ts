import type { RoadmapCourse } from '@bs23/contracts';
import { DashboardAttendanceReader } from './dashboard.attendance.js';
import { DashboardService } from './dashboard.service.js';

const PM = { pmId: 'PM001', workspaceId: 'ws1' };
const USER = { userId: 'BS0001', workspaceId: 'ws1' };
/** Wednesday 2 December 2026, noon in Dhaka. */
const NOW = new Date('2026-12-02T06:00:00Z');
const date = (s: string) => new Date(`${s}T00:00:00Z`);

const person = (userId: string, over: object = {}) => ({
  userId,
  name: `Name ${userId}`,
  position: 'BACKEND',
  attendanceMode: 'ONLINE',
  onboardDate: date('2026-11-01'),
  departureDate: null,
  archivedAt: null,
  ...over,
});

const course = (id: string, contentPct: number, over: Partial<RoadmapCourse> = {}): RoadmapCourse =>
  ({
    id,
    title: `Course ${id}`,
    dueDate: null,
    topics: [],
    progress: { contentPct, masteryPct: 0, done: 0, total: 0, mastered: 0, topics: 0 },
    ...over,
  }) as RoadmapCourse;

function setup() {
  const many = () => vi.fn().mockResolvedValue([]);
  const prisma = {
    user: { findMany: many(), groupBy: many(), findFirst: vi.fn().mockResolvedValue(person('BS0001')) },
    courseRequest: { count: vi.fn().mockResolvedValue(0) },
    sprintSubmission: { findMany: many() },
    courseAssignment: { findMany: many() },
    attempt: { findMany: many(), groupBy: many() },
    expertiseVersion: { findMany: many() },
    sectorSnapshot: { findMany: many() },
    questionSet: { findMany: many() },
    attendance: { findMany: many() },
    finalAssessment: { findMany: many() },
    publicHoliday: { findMany: many(), findFirst: vi.fn().mockResolvedValue(null) },
    leaveRequest: { findMany: many() },
    identityMapping: { findMany: many() },
    syncRun: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const learning = {
    getRoadmap: vi.fn().mockResolvedValue({ courses: [], overall: { contentPct: 0, masteryPct: 0 } }),
    getContentProgress: vi.fn().mockResolvedValue(new Map<string, number>()),
  };
  const service = new DashboardService(
    prisma as never,
    learning as never,
    new DashboardAttendanceReader(prisma as never),
  );
  service.now = () => NOW;
  return { service, prisma, learning };
}

describe('DashboardService.pmDashboard', () => {
  it('answers zeros for a PM with no users', async () => {
    const { service } = setup();
    const result = await service.pmDashboard(PM);
    expect(result.users).toEqual({ total: 0, active: 0, inactive: 0 });
    expect(result.attendance.rate).toBeNull();
    expect(result.topPerformers).toEqual([]);
    expect(result.growth.months).toEqual([]);
  });

  it('reads every user of the workspace, and counts figures only for the active ones', async () => {
    const { service, prisma } = setup();
    prisma.user.findMany.mockResolvedValue([
      person('BS0001'),
      person('BS0002', { position: 'QA' }),
      person('BS0003', { archivedAt: date('2026-11-30') }),
    ]);

    const result = await service.pmDashboard(PM);

    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ workspaceId: 'ws1' });
    const mine = { workspaceId: 'ws1', userId: { in: ['BS0001', 'BS0002'] } };
    expect(prisma.courseRequest.count).toHaveBeenCalledWith({ where: { ...mine, status: 'PENDING' } });
    expect(prisma.sprintSubmission.findMany.mock.calls[0][0].where).toMatchObject(mine);
    expect(result.users).toEqual({ total: 3, active: 2, inactive: 1 });
    expect(result.sectors).toContainEqual({ sector: 'sqa', count: 1 });
    expect(result.sectors.map((s) => s.sector)).not.toContain('other');
  });

  it('counts today’s sprint, late arrivals and the attendance rate', async () => {
    const { service, prisma } = setup();
    prisma.user.findMany.mockResolvedValue([
      person('BS0001', { attendanceMode: 'PHYSICAL' }),
      person('BS0002'),
      person('BS0003', { onboardDate: date('2026-12-10') }),
    ]);
    prisma.sprintSubmission.findMany.mockResolvedValue([{ userId: 'BS0002' }]);
    prisma.attendance.findMany.mockResolvedValue([
      {
        userId: 'BS0001',
        date: date('2026-12-02'),
        entryTime: new Date('1970-01-01T09:45:00Z'),
        exitTime: null,
        hours: null,
        lateMinutes: 15,
        isOfficeTrip: false,
        source: 'ERP',
      },
    ]);

    const result = await service.pmDashboard(PM);

    expect(result.sprint).toEqual({ done: 1, notDone: 1, eligible: 2 });
    expect(result.attendance).toMatchObject({ late: 1, wfh: 1, present: 0, absent: 0, rate: 100 });
  });

  it('counts completed courses and exam states', async () => {
    const { service, prisma, learning } = setup();
    prisma.user.findMany.mockResolvedValue([person('BS0001')]);
    prisma.courseAssignment.findMany.mockResolvedValue([
      { userId: 'BS0001', courseId: 'c1', dueDate: null },
      { userId: 'BS0001', courseId: 'c2', dueDate: date('2026-12-01') },
      { userId: 'BS0001', courseId: 'c3', dueDate: null },
    ]);
    prisma.questionSet.findMany.mockResolvedValue([
      { id: 's1', courseId: 'c1' },
      { id: 's2', courseId: 'c2' },
      { id: 's3', courseId: 'c3' },
    ]);
    prisma.attempt.groupBy.mockResolvedValue([{ userId: 'BS0001', questionSetId: 's1' }]);
    learning.getContentProgress.mockResolvedValue(
      new Map([
        ['BS0001:c1', 100],
        ['BS0001:c2', 0],
        ['BS0001:c3', 40],
      ]),
    );

    const result = await service.pmDashboard(PM);

    expect(result.courses).toEqual({ active: 2, completed: 1 });
    expect(result.exams).toEqual({ submitted: 1, inProgress: 1, overdue: 1 });
  });

  it('ranks the newest evaluation of each user', async () => {
    const { service, prisma } = setup();
    prisma.user.findMany.mockResolvedValue([person('BS0001'), person('BS0002')]);
    prisma.expertiseVersion.findMany.mockResolvedValue([
      { userId: 'BS0001', score: 4, total: 10, marksObtained: null, totalMarks: null },
      { userId: 'BS0002', score: 1, total: 10, marksObtained: 45, totalMarks: 50 },
      { userId: 'BS0001', score: 10, total: 10, marksObtained: null, totalMarks: null },
    ]);

    const result = await service.pmDashboard(PM);

    expect(result.topPerformers.map((p) => [p.userId, p.marks, p.total])).toEqual([
      ['BS0002', 45, 50],
      ['BS0001', 4, 10],
    ]);
  });

  it('builds sector growth from the stored snapshots', async () => {
    const { service, prisma } = setup();
    prisma.sectorSnapshot.findMany.mockResolvedValue([
      { month: '2026-10', sector: 'BACKEND', avgScore: 50 },
      { month: '2026-11', sector: 'BACKEND', avgScore: 60 },
    ]);

    const result = await service.pmDashboard(PM);

    expect(result.growth.months).toEqual(['2026-10', '2026-11']);
    expect(result.growth.rows.find((r) => r.sector === 'backend')).toMatchObject({ base: 50, current: 60, growth: 20 });
  });

  it('counts every user of the workspace in sector growth, but only the PM’s own elsewhere', async () => {
    const { service, prisma } = setup();
    // The PM manages nobody; another PM has one QA user.
    prisma.user.groupBy.mockResolvedValue([{ position: 'QA', _count: { _all: 1 } }]);

    const result = await service.pmDashboard(PM);

    expect(result.growth.rows.find((r) => r.sector === 'sqa')?.trainees).toBe(1);
    expect(result.sectors.find((s) => s.sector === 'sqa')?.count).toBe(0);
    expect(result.users.total).toBe(0);
  });
});

describe('DashboardService.traineeDashboard', () => {
  it('answers an empty dashboard for a user with nothing assigned', async () => {
    const { service } = setup();
    const result = await service.traineeDashboard(USER);
    expect(result.courses.total).toBe(0);
    expect(result.current).toBeNull();
    expect(result.assessments).toMatchObject({ total: 0, average: null, next: null });
    expect(result.attendance.from).toBe('2026-12-01');
  });

  describe('final assessments of the caller', () => {
    const row = (id: string, over: object = {}) => ({
      id, period: 'COURSE', courseId: 'C1', status: 'SUBMITTED', reportConfirmedAt: null, course: { title: 'Git for Beginners' }, ...over,
    });

    it('shows an unconfirmed course final as waiting for the PM\'s review, with no score, and never asks for the report', async () => {
      const { service, prisma } = setup();
      prisma.finalAssessment.findMany.mockResolvedValue([row('F1')]);
      const { finalAssessments } = await service.traineeDashboard(USER);
      expect(finalAssessments.items).toEqual([{ id: 'F1', kind: 'COURSE_FINAL', title: 'Final assessment: Git for Beginners', status: 'WAITING_FOR_REVIEW', score: null }]);
      expect(finalAssessments).toMatchObject({ total: 1, waiting: 0, resultsReady: 0 });
      expect(prisma.finalAssessment.findMany).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(prisma.finalAssessment.findMany.mock.calls[0]![0].select)).not.toContain('report"');
      expect(JSON.stringify(finalAssessments)).not.toMatch(/agentReport|transcript|comment/);
    });

    it('shows the score of a confirmed course final only', async () => {
      const { service, prisma } = setup();
      prisma.finalAssessment.findMany
        .mockResolvedValueOnce([row('F2', { reportConfirmedAt: new Date() }), row('F1')])
        .mockResolvedValueOnce([{ id: 'F2', report: { score: 73, transcript: [{ comment: 'secret comment' }] } }]);
      const { finalAssessments } = await service.traineeDashboard(USER);
      expect(finalAssessments.items.map((i) => [i.id, i.status, i.score])).toEqual([['F2', 'RESULT_READY', 73], ['F1', 'WAITING_FOR_REVIEW', null]]);
      expect(finalAssessments).toMatchObject({ total: 2, resultsReady: 1 });
      expect(JSON.stringify(finalAssessments)).not.toContain('secret comment');
    });

    it('counts assigned and in progress as waiting, shows Progress Checks without a score, and lists the newest 5', async () => {
      const { service, prisma } = setup();
      prisma.finalAssessment.findMany.mockResolvedValue([
        row('W1', { period: 'WEEKLY', courseId: null, course: null, status: 'ASSIGNED' }),
        row('W2', { period: 'MONTHLY', courseId: null, course: null, status: 'SUBMITTED' }),
        row('F1', { status: 'IN_PROGRESS' }),
        row('F2'), row('F3'), row('F4'),
      ]);
      const { finalAssessments } = await service.traineeDashboard(USER);
      expect(finalAssessments).toMatchObject({ total: 6, waiting: 2, resultsReady: 0 });
      expect(finalAssessments.items).toHaveLength(5);
      expect(finalAssessments.items.slice(0, 3)).toEqual([
        { id: 'W1', kind: 'PROGRESS_CHECK', title: 'Weekly Progress Check', status: 'ASSIGNED', score: null },
        { id: 'W2', kind: 'PROGRESS_CHECK', title: 'Monthly Progress Check', status: 'SUBMITTED', score: null },
        { id: 'F1', kind: 'COURSE_FINAL', title: 'Final assessment: Git for Beginners', status: 'IN_PROGRESS', score: null },
      ]);
    });

    it('reads only the caller\'s rows', async () => {
      const { service, prisma } = setup();
      await service.traineeDashboard(USER);
      expect(prisma.finalAssessment.findMany.mock.calls[0]![0].where).toEqual({ workspaceId: 'ws1', userId: 'BS0001' });
    });
  });

  it('reads only the caller’s own rows', async () => {
    const { service, prisma, learning } = setup();
    await service.traineeDashboard(USER);
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS0001', workspaceId: 'ws1' });
    expect(learning.getRoadmap).toHaveBeenCalledWith({ role: 'USER', userId: 'BS0001', workspaceId: 'ws1' });
    expect(prisma.attempt.findMany.mock.calls[0][0].where).toMatchObject({ userId: 'BS0001', workspaceId: 'ws1' });
  });

  it('counts an offline attempt as submitted but leaves it out of the average', async () => {
    const { service, prisma, learning } = setup();
    learning.getRoadmap.mockResolvedValue({ overall: { contentPct: 0 }, courses: [course('c1', 0)] });
    prisma.questionSet.findMany.mockResolvedValue([{ id: 's1', courseId: 'c1', title: 'Quiz 1' }]);
    prisma.attempt.findMany.mockResolvedValue([
      { questionSetId: 's1', status: 'PENDING_OFFLINE', finalScore: null, objectiveScore: 0, objectiveTotal: 4 },
    ]);

    const result = await service.traineeDashboard(USER);

    expect(result.assessments).toMatchObject({ completed: 1, upcoming: 0, attempts: 1, average: null });
  });

  it('picks the current course, its next lesson and the next assessment', async () => {
    const { service, prisma, learning } = setup();
    const lesson = (id: string, completed: boolean) => ({ id, title: `Lesson ${id}`, completed });
    learning.getRoadmap.mockResolvedValue({
      overall: { contentPct: 50, masteryPct: 0 },
      courses: [
        course('c1', 50, { topics: [{ id: 'm1', lessons: [lesson('l1', true), lesson('l2', false)] }] as never }),
        course('c2', 0),
      ],
    });
    prisma.questionSet.findMany.mockResolvedValue([
      { id: 's1', courseId: 'c1', title: 'Quiz 1' },
      { id: 's2', courseId: 'c2', title: 'Quiz 2' },
    ]);
    prisma.attempt.findMany.mockResolvedValue([
      { questionSetId: 's1', finalScore: null, objectiveScore: 3, objectiveTotal: 4 },
    ]);

    const result = await service.traineeDashboard(USER);

    expect(result.courses).toEqual({ total: 2, completed: 0, inProgress: 1, upcoming: 1, overall: 50 });
    expect(result.current?.nextUp).toEqual({ moduleId: 'm1', lessonId: 'l2', title: 'Lesson l2' });
    expect(result.assessments).toMatchObject({ total: 2, completed: 1, upcoming: 1, average: 75 });
    expect(result.assessments.next).toEqual({ setId: 's2', title: 'Course c2 – Quiz 2' });
  });
});
