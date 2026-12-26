import { describe, expect, it, vi, beforeEach } from 'vitest';
import { REPORT_SECTION_NAMES } from '@bs23/contracts';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { ReportsAggregator } from './reports.aggregator.js';

function createMockPrisma() {
  return {
    integration: { findMany: vi.fn().mockResolvedValue([]) },
    expertiseVersion: { findFirst: vi.fn().mockResolvedValue(null) },
    courseAssignment: { findMany: vi.fn().mockResolvedValue([]) },
    lessonProgress: { findMany: vi.fn().mockResolvedValue([]) },
    learnerTopicState: { findMany: vi.fn().mockResolvedValue([]) },
    attempt: { findMany: vi.fn().mockResolvedValue([]) },
    feedbackVersion: { findMany: vi.fn().mockResolvedValue([]) },
    attendance: { findMany: vi.fn().mockResolvedValue([]) },
    meetingAttendance: { findMany: vi.fn().mockResolvedValue([]) },
    leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    xpEvent: { findMany: vi.fn().mockResolvedValue([]), aggregate: vi.fn().mockResolvedValue({ _sum: { amount: null } }) },
    level: { findMany: vi.fn().mockResolvedValue([]) },
    streak: { findUnique: vi.fn().mockResolvedValue(null) },
    badgeAward: { findMany: vi.fn().mockResolvedValue([]) },
    sprintSubmission: { findMany: vi.fn().mockResolvedValue([]) },
    sprintTask: { findMany: vi.fn().mockResolvedValue([]) },
  };
}

describe('ReportsAggregator', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let aggregator: ReportsAggregator;

  beforeEach(() => {
    prisma = createMockPrisma();
    aggregator = new ReportsAggregator(prisma as unknown as PrismaService);
  });

  it('returns all 7 sections with unavailable markers when source data is empty', async () => {
    const evidence = await aggregator.buildEvidence({
      workspaceId: 'ws-1',
      userId: 'BS23001',
      periodStart: new Date('2026-11-01T00:00:00.000Z'),
      periodEnd: new Date('2026-11-07T00:00:00.000Z'),
    });

    expect(evidence.sections.map((s) => s.name)).toEqual([...REPORT_SECTION_NAMES]);
    expect(evidence.sections[0]?.lines[0]?.source).toBe('unavailable');
    expect(evidence.sections[1]?.lines[0]?.source).toBe('unavailable');
    expect(evidence.sections[6]?.lines[0]?.source).toBe('unavailable');
    expect(evidence.visualSummary).toEqual({
      contentCompletionPct: 0,
      modulesMasteredPct: 0,
      assessmentAveragePct: null,
      finalResultsCount: 0,
      sprintOnTimeRatePct: null,
      officeLateMinutes: [],
      meetingLateMinutes: [],
    });
  });

  it('aggregates metrics across all 7 areas and preserves source & REPORT_PENDING semantics', async () => {
    prisma.integration.findMany.mockResolvedValue([
      { key: 'ERP', status: 'CONNECTED' },
      { key: 'TEAMS', status: 'SAMPLE' },
      { key: 'AI', status: 'CONNECTED' },
    ]);
    prisma.expertiseVersion.findFirst.mockResolvedValue({
      version: 2,
      level: 'Intermediate',
      marksObtained: '85.50',
      totalMarks: 100,
      score: null,
      total: null,
      expertiseTechnologyResults: [{ skill: { name: 'TypeScript' }, status: 'Strong' }],
      proctoringViolations: [],
    });
    prisma.courseAssignment.findMany.mockResolvedValue([
      {
        course: {
          modules: [
            { id: 'm1', lessons: [{ id: 'l1' }, { id: 'l2' }] },
            { id: 'm2', lessons: [{ id: 'l3' }, { id: 'l4' }] },
          ],
        },
      },
    ]);
    prisma.lessonProgress.findMany.mockResolvedValue([{ lessonId: 'l1' }, { lessonId: 'l2' }, { lessonId: 'l3' }]);
    prisma.learnerTopicState.findMany.mockResolvedValue([{ moduleId: 'm1', state: 'MASTERED' }]);
    prisma.attempt.findMany.mockResolvedValue([
      {
        questionSet: { title: 'Git basics' },
        attemptNo: 1,
        mastered: true,
        submittedAt: new Date('2026-11-04T10:00:00.000Z'),
        status: 'FINAL',
        finalScore: 88,
        objectiveScore: 8,
        objectiveTotal: 10,
        integrityEvents: [{ id: 'ie-1' }],
      },
    ]);
    prisma.feedbackVersion.findMany.mockResolvedValue([
      { version: 3, text: 'Solid PR reviews', author: { name: 'Sarah PM' } },
    ]);
    prisma.attendance.findMany.mockResolvedValue([
      { date: new Date('2026-11-02T00:00:00.000Z'), lateMinutes: 10, source: 'ERP' },
      { date: new Date('2026-11-03T00:00:00.000Z'), lateMinutes: 0, source: 'PM_ENTERED' },
    ]);
    prisma.meetingAttendance.findMany.mockResolvedValue([
      { scheduledStart: new Date('2026-11-02T09:00:00.000Z'), status: 'ATTENDED', lateMinutes: 5 },
      { scheduledStart: new Date('2026-11-03T09:00:00.000Z'), status: 'REPORT_PENDING', lateMinutes: null },
    ]);
    prisma.leaveRequest.findMany.mockResolvedValue([{ id: 'leave-1' }]);
    prisma.xpEvent.findMany.mockResolvedValue([{ amount: 100 }, { amount: 50 }]);
    prisma.xpEvent.aggregate.mockResolvedValue({ _sum: { amount: 150 } });
    prisma.level.findMany.mockResolvedValue([{ name: 'Starter', minXp: 0 }, { name: 'Builder', minXp: 100 }, { name: 'Pro', minXp: 500 }]);
    prisma.streak.findUnique.mockResolvedValue({ current: 4, longest: 7 });
    prisma.badgeAward.findMany.mockResolvedValue([{ badge: { name: 'Early Bird' } }]);
    prisma.sprintSubmission.findMany.mockResolvedValue([{ onTime: true }, { onTime: false }]);
    prisma.sprintTask.findMany.mockResolvedValue([
      { done: true, actualHours: 3.5, blocker: '' },
      { done: false, actualHours: 2.0, blocker: 'Waiting on API' },
    ]);

    const evidence = await aggregator.buildEvidence({
      workspaceId: 'ws-1',
      userId: 'BS23001',
      periodStart: new Date('2026-11-01T00:00:00.000Z'),
      periodEnd: new Date('2026-11-07T00:00:00.000Z'),
    });

    expect(evidence.visualSummary).toEqual({
      contentCompletionPct: 75,
      modulesMasteredPct: 50,
      assessmentAveragePct: 88,
      finalResultsCount: 1,
      sprintOnTimeRatePct: 50,
      officeLateMinutes: [
        { date: '2026-11-02', lateMinutes: 10 },
        { date: '2026-11-03', lateMinutes: 0 },
      ],
      meetingLateMinutes: [
        { date: '2026-11-02', lateMinutes: 5 },
        { date: '2026-11-03', lateMinutes: null },
      ],
    });

    expect(prisma.xpEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'AWARDED' }),
      }),
    );

    // Gamification shows the total XP with the level it reaches (150 XP is "Builder"), not only the period XP.
    const gamification = evidence.sections.find((s) => s.name === 'Gamification');
    expect(gamification?.lines.find((l) => l.label.startsWith('Total XP and level'))?.value).toBe('150 XP · Level: Builder');

    const courses = evidence.sections.find((s) => s.name === 'Courses result');
    expect(courses?.lines.find((l) => l.label === 'Assessment: Git basics (attempt 1)')?.value).toBe('88% · final · mastered');

    const skill = evidence.sections.find((s) => s.name === 'Skill analysis result');
    expect(skill?.lines[0]?.value).toBe('v2 · Intermediate (85.5/100)');

    const rnd = evidence.sections.find((s) => s.name === 'LND feedback');
    expect(rnd?.lines[0]?.value).toBe('Solid PR reviews');
    expect(rnd?.lines[0]?.source).toBe('PM-entered');

    // The proctoring section shows the two review signals and no appeals figure; the attempts are read without appeals.
    const proctoring = evidence.sections.find((s) => s.name === 'Proctoring result');
    expect(proctoring?.lines.map((l) => l.label)).toEqual(['Skill quiz proctoring warnings', 'Course assessment integrity events']);
    expect(proctoring?.lines.map((l) => l.value)).toEqual(['0', '1']);
    expect(prisma.attempt.findMany.mock.calls[0]![0].include).toEqual({ integrityEvents: true, questionSet: { select: { title: true } } });

    const attendance = evidence.sections.find((s) => s.name === 'Attendance');
    expect(attendance?.lines[0]?.source).toBe('connected');
    expect(attendance?.lines[2]?.source).toBe('sample');
    expect(attendance?.lines[2]?.value).toContain('1 attended, 1 report pending (not absence)');
  });

  it('treats marksObtained=0 as valid, shows grading pending when null, and falls back to legacy score/total', async () => {
    prisma.expertiseVersion.findFirst.mockResolvedValueOnce({
      version: 1,
      level: 'Beginner',
      marksObtained: 0,
      totalMarks: 50,
      score: null,
      total: null,
      expertiseTechnologyResults: [],
      proctoringViolations: [],
    });
    const zeroResult = await aggregator.buildEvidence({
      workspaceId: 'ws-1',
      userId: 'BS23001',
      periodStart: new Date('2026-11-01T00:00:00.000Z'),
      periodEnd: new Date('2026-11-07T00:00:00.000Z'),
    });
    expect(zeroResult.sections[0]?.lines[0]?.value).toBe('v1 · Beginner (0/50)');

    prisma.expertiseVersion.findFirst.mockResolvedValueOnce({
      version: 2,
      level: null,
      marksObtained: null,
      totalMarks: 100,
      score: null,
      total: null,
      expertiseTechnologyResults: [],
      proctoringViolations: [],
    });
    const pendingResult = await aggregator.buildEvidence({
      workspaceId: 'ws-1',
      userId: 'BS23001',
      periodStart: new Date('2026-11-01T00:00:00.000Z'),
      periodEnd: new Date('2026-11-07T00:00:00.000Z'),
    });
    expect(pendingResult.sections[0]?.lines[0]?.value).toBe(
      'v2 · Assessed (grading pending (out of 100))',
    );

    prisma.expertiseVersion.findFirst.mockResolvedValueOnce({
      version: 1,
      level: 'Intermediate',
      marksObtained: null,
      totalMarks: null,
      score: 78,
      total: 100,
      expertiseTechnologyResults: [],
      proctoringViolations: [],
    });
    const legacyResult = await aggregator.buildEvidence({
      workspaceId: 'ws-1',
      userId: 'BS23001',
      periodStart: new Date('2026-11-01T00:00:00.000Z'),
      periodEnd: new Date('2026-11-07T00:00:00.000Z'),
    });
    expect(legacyResult.sections[0]?.lines[0]?.value).toBe('v1 · Intermediate (78/100)');
  });

  it('never reads the lines the directory writes itself (archive, activate) as LND feedback', async () => {
    await aggregator.buildEvidence({
      workspaceId: 'ws-1',
      userId: 'BS23001',
      periodStart: new Date('2026-11-01T00:00:00.000Z'),
      periodEnd: new Date('2026-11-07T00:00:00.000Z'),
    });
    const calls = prisma.feedbackVersion.findMany.mock.calls;
    expect(calls[calls.length - 1]?.[0].where.NOT).toEqual({ text: { startsWith: '[System] ' } });
  });
});
