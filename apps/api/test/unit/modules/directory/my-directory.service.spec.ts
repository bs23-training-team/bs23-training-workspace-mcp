import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { MAX_BIO_LENGTH, MAX_NAME_LENGTH, MyDirectoryService } from '../../../../src/modules/directory/my-directory.service.js';

describe('MyDirectoryService', () => {
  const prisma = { user: { findFirst: vi.fn(), update: vi.fn() } };
  let service: MyDirectoryService;

  const row = (over: Record<string, unknown> = {}) => ({
    userId: 'BS23001',
    name: 'Brishty Das',
    bio: 'Learn APIs.',
    photoPath: null,
    email: 'brishty@bs23.test',
    position: 'FULLSTACK',
    attendanceMode: 'PHYSICAL',
    onboardDate: new Date('2026-09-01T00:00:00Z'),
    expertise: null,
    billType: null,
    nonBilledSince: null,
    sbu: null,
    plannedStatus: null,
    experience: null,
    notes: null,
    memberships: [{ team: { id: 't2', name: 'Beta' } }, { team: { id: 't1', name: 'Alpha' } }],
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
    prisma.user.update.mockReset().mockResolvedValue(row());
    const moduleRef = await Test.createTestingModule({
      providers: [MyDirectoryService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(MyDirectoryService);
  });

  describe('getMine', () => {
    it('returns the profile fields and the read-only details, teams sorted, date-only onboarding date', async () => {
      await expect(service.getMine('BS23001')).resolves.toEqual({
        userId: 'BS23001',
        name: 'Brishty Das',
        bio: 'Learn APIs.',
        photoPath: null,
        email: 'brishty@bs23.test',
        position: 'FULLSTACK',
        attendanceMode: 'PHYSICAL',
        teams: [
          { id: 't1', name: 'Alpha' },
          { id: 't2', name: 'Beta' },
        ],
        onboardDate: '2026-09-01',
        expertise: null,
        billType: null,
        nonBilledSince: null,
        sbu: null,
        plannedStatus: null,
        durationDays: null,
        experience: null,
        notes: null,
      });
    });

    it('lets the user read their own Central R&D details (the date as YYYY-MM-DD)', async () => {
      prisma.user.findFirst.mockResolvedValue(
        row({
          expertise: 'QA automation',
          billType: 'Billed',
          nonBilledSince: new Date('2026-12-14T00:00:00Z'),
          sbu: 'SBU 3',
          plannedStatus: 'Moves to project Y in March',
          experience: '4 years',
          notes: 'Prefers backend work.',
        }),
      );
      await expect(service.getMine('BS23001')).resolves.toMatchObject({
        expertise: 'QA automation',
        billType: 'Billed',
        nonBilledSince: '2026-12-14',
        sbu: 'SBU 3',
        plannedStatus: 'Moves to project Y in March',
        durationDays: 16,
        experience: '4 years',
        notes: 'Prefers backend work.',
      });
      const arg = prisma.user.findFirst.mock.calls[0][0];
      expect(arg.where).toEqual({ userId: 'BS23001', archivedAt: null });
      for (const column of ['expertise', 'billType', 'nonBilledSince', 'sbu', 'plannedStatus', 'experience', 'notes']) {
        expect(arg.select[column]).toBe(true);
      }
      expect(arg.select).not.toHaveProperty('duration');
    });

    it('gives the user their own Duration (Days): 0 for today, null for no date or a future date', async () => {
      const days = async (nonBilledSince: Date | null) => {
        prisma.user.findFirst.mockResolvedValue(row({ nonBilledSince }));
        return (await service.getMine('BS23001')).durationDays;
      };
      expect(await days(new Date('2026-12-30T00:00:00Z'))).toBe(0);
      expect(await days(new Date('2026-12-14T00:00:00Z'))).toBe(16);
      expect(await days(null)).toBeNull();
      expect(await days(new Date('2027-02-01T00:00:00Z'))).toBeNull();
    });

    it('shows no PM-side private data (no PM, feedback, assessment settings, departure date)', async () => {
      const result = await service.getMine('BS23001');
      for (const key of ['pmId', 'feedback', 'skillAssessmentMinutes', 'departureDate', 'resource']) {
        expect(result).not.toHaveProperty(key);
      }
    });

    it('only asks for an active user and only current teams', async () => {
      await service.getMine('BS23001');
      const arg = prisma.user.findFirst.mock.calls[0][0];
      expect(arg.where).toEqual({ userId: 'BS23001', archivedAt: null });
      expect(arg.select.memberships.where).toEqual({ leftAt: null, team: { archivedAt: null } });
    });

    it('is "not found" for an unknown or archived user', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.getMine('BS99999')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('works for a user in no team', async () => {
      prisma.user.findFirst.mockResolvedValue(row({ memberships: [] }));
      expect((await service.getMine('BS23001')).teams).toEqual([]);
    });
  });

  describe('updateMine', () => {
    it('refuses an empty or blank name', async () => {
      await expect(service.updateMine('BS23001', '   ', 'x')).rejects.toThrow('Display name cannot be empty.');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('refuses a name or bio that is too long', async () => {
      await expect(service.updateMine('BS23001', 'x'.repeat(MAX_NAME_LENGTH + 1), '')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(service.updateMine('BS23001', 'B', 'x'.repeat(MAX_BIO_LENGTH + 1))).rejects.toThrow('at most 1000');
    });

    it('is "not found" for an unknown or archived user', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.updateMine('BS99999', 'B', '')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('changes ONLY name and bio (trimmed); an empty bio is saved as null', async () => {
      await service.updateMine('BS23001', '  New Name ', '   ');
      const arg = prisma.user.update.mock.calls[0][0];
      expect(arg.where).toEqual({ userId: 'BS23001' });
      expect(arg.data).toEqual({ name: 'New Name', bio: null });
      await service.updateMine('BS23001', 'B', ' Learn APIs ');
      expect(prisma.user.update.mock.calls[1][0].data).toEqual({ name: 'B', bio: 'Learn APIs' });
    });

    it('returns the updated page', async () => {
      prisma.user.update.mockResolvedValue(row({ name: 'New Name' }));
      expect((await service.updateMine('BS23001', 'New Name', '')).name).toBe('New Name');
    });
  });

  describe('photo', () => {
    const url = 'data:image/jpeg;base64,' + Buffer.from('tiny').toString('base64');

    it('stores a small picture and changes only photoPath', async () => {
      await service.setPhoto('BS23001', url);
      const arg = prisma.user.update.mock.calls[0][0];
      expect(arg.where).toEqual({ userId: 'BS23001' });
      expect(arg.data).toEqual({ photoPath: url });
    });

    it('removes the picture', async () => {
      await service.removePhoto('BS23001');
      expect(prisma.user.update.mock.calls[0][0].data).toEqual({ photoPath: null });
    });

    it('refuses a bad picture before touching the database', async () => {
      await expect(service.setPhoto('BS23001', 'https://x.com/a.png')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('answers not found for an archived or unknown user', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.setPhoto('BS23001', url)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.removePhoto('BS23001')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });
});
