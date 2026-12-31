import { Test } from '@nestjs/testing';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { UserProfileService } from '../../../../src/modules/directory/user-profile.service.js';

const PM = { pmId: 'PM001', workspaceId: 'ws1' };

describe('UserProfileService.getProfile', () => {
  const prisma = { user: { findFirst: vi.fn() } };
  let service: UserProfileService;

  const row = (over: Record<string, unknown> = {}) => ({
    userId: 'BS23001',
    pmId: 'PM001',
    name: 'Brishty Das',
    email: 'brishty@bs23.test',
    photoPath: null,
    bio: 'Wants to learn APIs.',
    position: 'FULLSTACK',
    resource: 'TRAINEE',
    attendanceMode: 'PHYSICAL',
    onboardDate: new Date('2026-09-01T00:00:00Z'),
    departureDate: new Date('2026-12-01T00:00:00Z'),
    skillAssessmentMinutes: 60,
    skillAssessmentMarks: 100,
    mustChangePassword: false,
    archivedAt: null,
    expertise: null,
    billType: null,
    nonBilledSince: null,
    sbu: null,
    plannedStatus: null,
    experience: null,
    notes: null,
    autoFilledFields: [],
    userSkills: [{ skill: { name: 'SQL' } }, { skill: { name: 'React' } }],
    memberships: [{ team: { id: 't2', name: 'Beta' } }, { team: { id: 't1', name: 'Alpha' } }],
    expertiseVersions: [],
    feedbackVersions: [
      { version: 2, text: 'Better.', authorId: 'PM001', createdAt: new Date('2026-10-02T10:00:00Z'), author: { name: 'Sarah' } },
      { version: 1, text: 'Start.', authorId: 'PM001', createdAt: new Date('2026-10-01T10:00:00Z'), author: { name: 'Sarah' } },
    ],
    ...over,
  });

  // A fixed clock: 16:00 on 30 December 2026 in Asia/Dhaka. Only Date is faked.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  beforeEach(async () => {
    prisma.user.findFirst.mockReset().mockResolvedValue(row());
    const moduleRef = await Test.createTestingModule({
      providers: [UserProfileService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(UserProfileService);
  });

  it('only looks inside the PM workspace and says "not found" otherwise', async () => {
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.getProfile(PM, 'BS99999')).rejects.toThrow('User not found.');
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS99999', workspaceId: 'ws1' });
  });

  it('returns the seven Central R&D details (the date as YYYY-MM-DD), null when not set, and selects those columns', async () => {
    expect(await service.getProfile(PM, 'BS23001')).toMatchObject({
      expertise: null,
      billType: null,
      nonBilledSince: null,
      sbu: null,
      plannedStatus: null,
      durationDays: null,
      experience: null,
      notes: null,
    });
    prisma.user.findFirst.mockResolvedValue(
      row({
        resource: 'CENTRAL_RND',
        expertise: 'Java',
        billType: 'Billed',
        nonBilledSince: new Date('2026-12-14T00:00:00Z'),
        sbu: 'SBU 1',
        plannedStatus: 'Ready for a new project',
        experience: '5 years',
        notes: 'Ready for a new project.',
      }),
    );
    expect(await service.getProfile(PM, 'BS23001')).toMatchObject({
      expertise: 'Java',
      billType: 'Billed',
      nonBilledSince: '2026-12-14',
      sbu: 'SBU 1',
      plannedStatus: 'Ready for a new project',
      durationDays: 16,
      experience: '5 years',
      notes: 'Ready for a new project.',
    });
    const sel = prisma.user.findFirst.mock.calls[0][0].select;
    for (const column of ['expertise', 'billType', 'nonBilledSince', 'sbu', 'plannedStatus', 'experience', 'notes']) {
      expect(sel[column]).toBe(true);
    }
    expect(sel).not.toHaveProperty('duration');
  });

  it('returns the fields a user upload filled with a default (empty for a user nobody uploaded), and selects that column', async () => {
    expect((await service.getProfile(PM, 'BS23001')).autoFilledFields).toEqual([]);
    prisma.user.findFirst.mockResolvedValue(row({ autoFilledFields: ['attendanceMode'] }));
    expect((await service.getProfile(PM, 'BS23001')).autoFilledFields).toEqual(['attendanceMode']);
    expect(prisma.user.findFirst.mock.calls[1][0].select.autoFilledFields).toBe(true);
  });

  it('calculates Duration (Days) from the non-billed date to today in Asia/Dhaka: 0 for today, null for no date or a future date', async () => {
    const days = async (nonBilledSince: Date | null) => {
      prisma.user.findFirst.mockResolvedValue(row({ nonBilledSince }));
      return (await service.getProfile(PM, 'BS23001')).durationDays;
    };
    expect(await days(new Date('2026-12-30T00:00:00Z'))).toBe(0);
    expect(await days(new Date('2026-12-14T00:00:00Z'))).toBe(16);
    expect(await days(null)).toBeNull();
    expect(await days(new Date('2027-01-05T00:00:00Z'))).toBeNull();
  });

  it('only lists current teams (left or archived teams are skipped)', async () => {
    await service.getProfile(PM, 'BS23001');
    const sel = prisma.user.findFirst.mock.calls[0][0].select;
    expect(sel.memberships.where).toEqual({ leftAt: null, team: { archivedAt: null } });
  });

  it('maps the profile: sorted skills and teams, date-only dates, feedback newest first', async () => {
    const p = await service.getProfile(PM, 'BS23001');
    expect(p).toMatchObject({
      userId: 'BS23001',
      onboardDate: '2026-09-01',
      departureDate: '2026-12-01',
      skillAssessmentMinutes: 60,
      skillAssessmentMarks: 100,
      skills: ['React', 'SQL'],
      teams: [
        { id: 't1', name: 'Alpha' },
        { id: 't2', name: 'Beta' },
      ],
      archivedAt: null,
      mustChangePassword: false,
    });
    expect(p.feedback).toEqual([
      { version: 2, text: 'Better.', authorId: 'PM001', authorName: 'Sarah', createdAt: '2026-10-02T10:00:00.000Z' },
      { version: 1, text: 'Start.', authorId: 'PM001', authorName: 'Sarah', createdAt: '2026-10-01T10:00:00.000Z' },
    ]);
  });

  it('shows the skills chosen in the Skill Assessment when no skill is saved on the user', async () => {
    prisma.user.findFirst.mockResolvedValue(
      row({ userSkills: [], expertiseVersions: [{ intake: { q1: 'Currently learning', q2: ['Web Development'], q3: ['Backend'], q4: ['React', 'JavaScript'] } }] }),
    );
    expect((await service.getProfile(PM, 'BS23001')).skills).toEqual(['JavaScript', 'React']);
  });

  it('shows no skills for a form of another shape or no form at all', async () => {
    prisma.user.findFirst.mockResolvedValue(row({ userSkills: [], expertiseVersions: [{ intake: { retakeIntakeSubmitted: true } }] }));
    expect((await service.getProfile(PM, 'BS23001')).skills).toEqual([]);
    prisma.user.findFirst.mockResolvedValue(row({ userSkills: [], expertiseVersions: [] }));
    expect((await service.getProfile(PM, 'BS23001')).skills).toEqual([]);
  });

  it('reads the feedback history for every PM and says managedByYou', async () => {
    const own = await service.getProfile(PM, 'BS23001');
    expect(own.managedByYou).toBe(true);
    // No filter on the feedback rows: every PM reads the same history.
    expect(prisma.user.findFirst.mock.calls[0][0].select.feedbackVersions).not.toHaveProperty('where');

    // A user created by another PM of the workspace: managedByYou is true too, and the feedback is returned.
    prisma.user.findFirst.mockResolvedValue(row({ pmId: 'PM002' }));
    const other = await service.getProfile(PM, 'BS23002');
    expect(other.managedByYou).toBe(true);
    expect(other.feedback).toHaveLength(2);
  });

  it('opens an archived user and reactivated user (no departure date)', async () => {
    prisma.user.findFirst.mockResolvedValue(
      row({ archivedAt: new Date('2026-08-02T00:00:00Z'), departureDate: null, feedbackVersions: [] }),
    );
    const p = await service.getProfile(PM, 'BS23005');
    expect(p.archivedAt).toBe('2026-08-02T00:00:00.000Z');
    expect(p.departureDate).toBeNull();
    expect(p.feedback).toEqual([]);
  });
});
