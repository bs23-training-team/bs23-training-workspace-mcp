import { NotFoundException } from '@nestjs/common';
import { ExpertiseSkillProfileService } from '../../../../src/modules/assessment/expertise-skill-profile.service.js';

const PM = { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' as const };

const intake = {
  q1: 'Currently learning',
  q2: ['Web Development'],
  q3: ['Backend'],
  q4: ['React', 'Node.js'],
};

describe('ExpertiseSkillProfileService', () => {
  const prisma = { user: { findFirst: vi.fn() }, expertiseVersion: { findFirst: vi.fn() }, recommendation: { findMany: vi.fn() } };
  const skillResults = { readForReview: vi.fn() };
  const service = new ExpertiseSkillProfileService(prisma as never, skillResults as never);

  const version = (over: Record<string, unknown> = {}) => ({
    id: 'v1',
    version: 1,
    status: 'SUBMITTED',
    level: 'Beginner',
    submittedAt: new Date('2026-12-01T10:00:00Z'),
    intake,
    marksObtained: 12,
    totalMarks: 20,
    analysis: { strengths: ['React'] },
    analysedAt: new Date('2026-12-01T11:00:00Z'),
    ...over,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.user.findFirst.mockResolvedValue({ userId: 'BS23001', name: 'Ann' });
    prisma.expertiseVersion.findFirst.mockResolvedValue(version());
    prisma.recommendation.findMany.mockResolvedValue([]);
    skillResults.readForReview.mockResolvedValue({ marksObtained: 12, totalMarks: 20, skills: [] });
  });

  it('reads any user of the workspace, whoever manages the user (no pmId in the lookups)', async () => {
    await service.readLatest(PM, 'BS23001');
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1' });
    expect(prisma.expertiseVersion.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1' });
    expect(prisma.expertiseVersion.findFirst.mock.calls[0][0].orderBy).toEqual({ version: 'desc' });
  });

  it('returns the form, the chosen skills, the result and the saved analysis', async () => {
    const r = await service.readLatest(PM, 'BS23001');
    expect(r.user).toEqual({ userId: 'BS23001', name: 'Ann' });
    expect(r.assessment).toMatchObject({
      id: 'v1',
      status: 'SUBMITTED',
      selectedSkills: ['React', 'Node.js'],
      intake,
      results: { marksObtained: 12, totalMarks: 20, skills: [] },
      analysis: { strengths: ['React'] },
    });
    expect(skillResults.readForReview).toHaveBeenCalledWith('ws1', 'v1');
  });

  it('has no result before grading and does not ask for one', async () => {
    prisma.expertiseVersion.findFirst.mockResolvedValue(
      version({ status: 'IN_PROGRESS', marksObtained: null, analysis: null, analysedAt: null }),
    );
    const r = await service.readLatest(PM, 'BS23001');
    expect(r.assessment?.results).toBeNull();
    expect(r.assessment?.analysis).toBeNull();
    expect(skillResults.readForReview).not.toHaveBeenCalled();
  });

  it('lists no skills when the saved form has another shape (a retake)', async () => {
    prisma.expertiseVersion.findFirst.mockResolvedValue(version({ intake: { retakeIntakeSubmitted: true } }));
    expect((await service.readLatest(PM, 'BS23001')).assessment?.selectedSkills).toEqual([]);
  });

  it('answers assessment: null for a user who has not started', async () => {
    prisma.expertiseVersion.findFirst.mockResolvedValue(null);
    await expect(service.readLatest(PM, 'BS23001')).resolves.toEqual({
      user: { userId: 'BS23001', name: 'Ann' },
      assessment: null,
      recommendations: [],
    });
  });

  it('lists the courses suggested to the user, whoever manages the user', async () => {
    prisma.recommendation.findMany.mockResolvedValue([
      { id: 'r1', courseId: 'c1', proposedTitle: null, proposedSkill: 'React', reason: 'React: Needs revision (High priority)', priority: 'HIGH', status: 'SUGGESTED', course: { title: 'React basics' } },
      { id: 'r2', courseId: null, proposedTitle: 'Node intro', proposedSkill: 'Node.js', reason: 'Node.js: Developing', priority: 'MEDIUM', status: 'SUGGESTED', course: null },
    ]);
    const r = await service.readLatest(PM, 'BS23001');
    expect(prisma.recommendation.findMany.mock.calls[0][0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1' });
    expect(r.recommendations.map((x) => x.title)).toEqual(['React basics', 'Node intro']);
  });

  it('is "not found" for a user of another workspace or an unknown user', async () => {
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.readLatest(PM, 'NOPE')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.expertiseVersion.findFirst).not.toHaveBeenCalled();
  });
});
