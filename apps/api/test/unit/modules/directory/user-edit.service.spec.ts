import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { UpdateUserRequest } from '@bs23/contracts';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { UserEditService } from '../../../../src/modules/directory/user-edit.service.js';
import { UserProfileService } from '../../../../src/modules/directory/user-profile.service.js';

const PM = { pmId: 'PM001', workspaceId: 'ws1' };

describe('UserEditService.updateUser', () => {
  const prisma = {
    pm: { findFirst: vi.fn() },
    user: { findFirst: vi.fn(), update: vi.fn() },
    team: { findMany: vi.fn() },
    feedbackVersion: { findFirst: vi.fn(), create: vi.fn() },
    membership: { findMany: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() },
    $transaction: vi.fn(),
  };
  const profiles = { getProfile: vi.fn() };
  let service: UserEditService;

  const valid = (over: Partial<UpdateUserRequest> = {}): UpdateUserRequest => ({
    name: ' Brishty Das ',
    email: ' brishty@bs23.test ',
    position: 'FULLSTACK',
    resource: 'TRAINEE',
    attendanceMode: 'PHYSICAL',
    onboardDate: '2026-11-01',
    departureDate: '2027-01-31',
    teamIds: ['t1'],
    ...over,
  });

  const run = (over: Partial<UpdateUserRequest> = {}) => service.updateUser(PM, 'BS23001', valid(over));

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));

    prisma.pm.findFirst.mockReset().mockResolvedValue(null);
    prisma.user.findFirst.mockReset().mockImplementation(({ where }: { where: Record<string, unknown> }) =>
      // 1st kind of call: the user being edited. 2nd kind: "someone else with this email".
      where.userId === 'BS23001'
        ? Promise.resolve({ pmId: 'PM001', archivedAt: null, departureDate: new Date('2027-01-31T00:00:00Z') })
        : Promise.resolve(null),
    );
    prisma.user.update.mockReset().mockResolvedValue({});
    prisma.team.findMany.mockReset().mockResolvedValue([{ id: 't1' }]);
    prisma.membership.findMany.mockReset().mockResolvedValue([{ teamId: 't1' }]);
    prisma.membership.updateMany.mockReset().mockResolvedValue({ count: 1 });
    prisma.membership.upsert.mockReset().mockResolvedValue({});
    prisma.$transaction.mockReset().mockImplementation((cb: (tx: unknown) => unknown) => cb(prisma));
    profiles.getProfile.mockReset().mockResolvedValue({ userId: 'BS23001' });

    const moduleRef = await Test.createTestingModule({
      providers: [
        UserEditService,
        { provide: PrismaService, useValue: prisma },
        { provide: UserProfileService, useValue: profiles },
      ],
    }).compile();
    service = moduleRef.get(UserEditService);
  });

  afterEach(() => vi.useRealTimers());

  describe('who and what', () => {

    it('says "not found" for a user outside the PM workspace', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(run()).rejects.toThrow('User not found.');
      expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1' });
    });

    it('edits a user created by another PM of the same workspace', async () => {
      prisma.user.findFirst.mockImplementation(({ where }: { where: Record<string, unknown> }) =>
        where.userId === 'BS23001'
          ? Promise.resolve({ pmId: 'PM002', archivedAt: null, departureDate: new Date('2027-01-31T00:00:00Z') })
          : Promise.resolve(null),
      );
      await expect(run()).resolves.toEqual({ userId: 'BS23001' });
      expect(prisma.user.update).toHaveBeenCalledTimes(1);
      // The lookup stays inside the PM's workspace; the user's pmId is not part of it.
      expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1' });
    });

    it('changes nothing for a user of ANOTHER workspace (not found, no write)', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(run()).rejects.toThrow('User not found.');
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.membership.updateMany).not.toHaveBeenCalled();
      expect(prisma.membership.upsert).not.toHaveBeenCalled();
    });
  });

  describe('validation', () => {
    it.each([
      [{ name: '  ' }, 'Fill in every required field.'],
      [{ email: '' }, 'Fill in every required field.'],
      [{ onboardDate: '' }, 'Fill in every required field.'],
      [{ email: 'not-an-email' }, 'Enter a valid email address.'],
      [{ teamIds: [] }, 'Choose a team.'],
      [{ skillAssessmentMinutes: 0 }, 'Time allowed: Time must be a whole number of minutes, 1 or more.'],
      [{ skillAssessmentMinutes: -1 }, 'Time allowed: Time must be a whole number of minutes, 1 or more.'],
      [{ skillAssessmentMinutes: 20.5 }, 'Time allowed: Time must be a whole number of minutes, 1 or more.'],
      [{ skillAssessmentMinutes: Number.NaN }, 'Time allowed: Time must be a whole number of minutes, 1 or more.'],
      [{ skillAssessmentMinutes: 'abc' }, 'Time allowed: Time must be a whole number of minutes, 1 or more.'],
      [{ skillAssessmentMinutes: 2147483648 }, 'Time allowed: Time must be a whole number of minutes, 1 or more.'],
      [{ skillAssessmentMarks: 0 }, 'Total marks must be a whole number from 1 to 1000.'],
      [{ skillAssessmentMarks: 1001 }, 'Total marks must be a whole number from 1 to 1000.'],
      [{ onboardDate: '01/11/2026' }, 'Enter dates as YYYY-MM-DD.'],
      [{ onboardDate: '2026-02-30' }, 'Enter dates as YYYY-MM-DD.'],
      [{ departureDate: 'soon' }, 'Enter dates as YYYY-MM-DD.'],
    ] as const)('rejects %j', async (over, message) => {
      await expect(run(over as Partial<UpdateUserRequest>)).rejects.toThrow(message);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('accepts the limits 1/1000 marks', async () => {
      await run({ skillAssessmentMinutes: 180, skillAssessmentMarks: 1 });
      await run({ skillAssessmentMinutes: 1, skillAssessmentMarks: 1000 });
      expect(prisma.user.update).toHaveBeenCalledTimes(2);
    });

    it.each([1, 30, 180, 181, 240, 300, 600, 2147483647])('accepts %i minutes', async (minutes) => {
      await run({ skillAssessmentMinutes: minutes });
      expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('departure date', () => {
    it('must be after the onboarding date', async () => {
      await expect(run({ departureDate: '2026-11-01' })).rejects.toThrow(
        'The departure date must be after the onboarding date.',
      );
    });

    it('a changed date must be after today', async () => {
      await expect(run({ departureDate: '2026-11-20' })).rejects.toThrow(
        'The departure date has already passed. Choose a date after today.',
      );
      await expect(run({ departureDate: '2026-11-10' })).rejects.toThrow(
        'The departure date has already passed.',
      );
    });

    it('an unchanged date is fine even if it is already close or past', async () => {
      prisma.user.findFirst.mockImplementation(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          where.userId === 'BS23001'
            ? { pmId: 'PM001', archivedAt: null, departureDate: new Date('2026-11-15T00:00:00Z') }
            : null,
        ),
      );
      await run({ departureDate: '2026-11-15' });
      expect(prisma.user.update).toHaveBeenCalled();
    });

    it('cannot be removed when the user already has one', async () => {
      await expect(run({ departureDate: null })).rejects.toThrow('Choose a departure date.');
    });

    describe('Central R&D users', () => {
      /** The user being edited: a Central R&D user, with or without a departure date. Everything else is the default. */
      const centralRnd = (departureDate: Date | null, over: Record<string, unknown> = {}) =>
        prisma.user.findFirst.mockImplementation(({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(where.userId === 'BS23001' ? { pmId: 'PM001', archivedAt: null, departureDate, resource: 'CENTRAL_RND', ...over } : null),
        );

      it('may clear the departure date, even when the user had one before', async () => {
        centralRnd(new Date('2027-01-31T00:00:00Z'));
        await run({ resource: 'CENTRAL_RND', departureDate: null });
        expect(prisma.user.update.mock.calls[0][0].data.departureDate).toBeNull();
      });

      it('may have no departure date and keep saving other changes', async () => {
        centralRnd(null);
        await run({ resource: 'CENTRAL_RND', departureDate: null, name: 'New Name' });
        expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ name: 'New Name', departureDate: null });
      });

      it('still checks a departure date that is sent (after the onboarding date)', async () => {
        centralRnd(null);
        await expect(run({ resource: 'CENTRAL_RND', departureDate: '2026-11-01' })).rejects.toThrow('The departure date must be after the onboarding date.');
      });

      it('may become Central R&D with no date, from a user who had one', async () => {
        await run({ resource: 'CENTRAL_RND', departureDate: null });
        expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ resource: 'CENTRAL_RND', departureDate: null });
      });

      it.each(['TRAINEE', 'INDUSTRIAL_ATTACHMENT', 'SBU'] as const)(
        'answers 400 when the resource changes to %s and the date is empty (they had none as Central R&D)',
        async (resource) => {
          centralRnd(null);
          await expect(run({ resource, departureDate: null })).rejects.toThrow('Choose a departure date.');
          expect(prisma.user.update).not.toHaveBeenCalled();
        },
      );

      it('accepts the change to another resource when a valid date comes with it', async () => {
        centralRnd(null);
        await run({ resource: 'TRAINEE', departureDate: '2027-03-01' });
        expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ resource: 'TRAINEE', departureDate: new Date('2027-03-01T00:00:00Z') });
      });

      it('keeps the archived rule: an archived user still needs a new date to come back', async () => {
        centralRnd(null, { archivedAt: new Date('2026-08-02T00:00:00Z') });
        await expect(run({ resource: 'CENTRAL_RND', departureDate: null })).rejects.toThrow(
          'Set a new departure date after today to move this user back to All Users.',
        );
      });
    });

    it('stays required for the other three types: clearing it is refused, whichever the type', async () => {
      for (const resource of ['TRAINEE', 'INDUSTRIAL_ATTACHMENT', 'SBU'] as const) {
        prisma.user.findFirst.mockImplementation(({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(where.userId === 'BS23001' ? { pmId: 'PM001', archivedAt: null, departureDate: new Date('2027-01-31T00:00:00Z'), resource } : null),
        );
        await expect(run({ resource, departureDate: null })).rejects.toThrow('Choose a departure date.');
      }
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('may stay empty for a user who has none (reactivated earlier)', async () => {
      prisma.user.findFirst.mockImplementation(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(where.userId === 'BS23001' ? { pmId: 'PM001', archivedAt: null, departureDate: null } : null),
      );
      await run({ departureDate: null });
      expect(prisma.user.update.mock.calls[0][0].data.departureDate).toBeNull();
    });
  });

  describe('archived user', () => {
    beforeEach(() => {
      prisma.user.findFirst.mockImplementation(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          where.userId === 'BS23001'
            ? {
                pmId: 'PM001',
                archivedAt: new Date('2026-08-02T00:00:00Z'),
                departureDate: new Date('2026-08-01T00:00:00Z'),
              }
            : null,
        ),
      );
    });

    it('needs a new departure date after today', async () => {
      const message = 'Set a new departure date after today to move this user back to All Users.';
      await expect(run({ departureDate: null })).rejects.toThrow(message);
      await expect(run({ departureDate: '2026-11-20' })).rejects.toThrow(message);
    });

    it('is reactivated (archivedAt cleared) by a new departure date', async () => {
      prisma.feedbackVersion.findFirst.mockResolvedValue({ version: 6 });
      await run({ departureDate: '2027-03-01' });
      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ archivedAt: null });
      // The same history line as Active leaves.
      expect(prisma.feedbackVersion.create.mock.calls[0][0].data).toMatchObject({ version: 7, text: '[System] Activated. Departure date 2027-03-01.' });
    });
  });

  describe('email', () => {
    it('is refused when another user has it (ignoring upper/lower case)', async () => {
      prisma.user.findFirst.mockImplementation(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          where.userId === 'BS23001'
            ? { pmId: 'PM001', archivedAt: null, departureDate: new Date('2027-01-31T00:00:00Z') }
            : { userId: 'BS23002' },
        ),
      );
      await expect(run()).rejects.toBeInstanceOf(ConflictException);
    });

    it('is refused when a PM has it', async () => {
      prisma.pm.findFirst.mockResolvedValue({ pmId: 'PM001' });
      await expect(run()).rejects.toThrow('An account with this email already exists.');
    });

    it('does not count the user own current email as a duplicate', async () => {
      await run();
      const dup = prisma.user.findFirst.mock.calls.find((c) => c[0].where.NOT)?.[0].where;
      expect(dup).toMatchObject({ NOT: { userId: 'BS23001' } });
    });
  });

  describe('teams', () => {
    it('refuses a team that does not exist, is archived or is in another workspace', async () => {
      prisma.team.findMany.mockResolvedValue([]);
      await expect(run()).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.team.findMany.mock.calls[0][0].where).toEqual({
        id: { in: ['t1'] },
        workspaceId: 'ws1',
        archivedAt: null,
      });
    });

    it('ignores a team id that is sent twice', async () => {
      await run({ teamIds: ['t1', 't1'] });
      expect(prisma.team.findMany.mock.calls[0][0].where.id).toEqual({ in: ['t1'] });
    });

    it('does nothing to memberships when the teams are unchanged', async () => {
      await run();
      expect(prisma.membership.updateMany).not.toHaveBeenCalled();
      expect(prisma.membership.upsert).not.toHaveBeenCalled();
    });

    it('sets leftAt (never deletes) for a team the user leaves', async () => {
      prisma.membership.findMany.mockResolvedValue([{ teamId: 't1' }, { teamId: 't2' }]);
      await run({ teamIds: ['t1'] });
      const call = prisma.membership.updateMany.mock.calls[0][0];
      expect(call.where).toEqual({ userId: 'BS23001', teamId: { in: ['t2'] }, leftAt: null });
      expect(call.data.leftAt).toEqual(new Date('2026-11-20T10:00:00Z'));
    });

    it('adds a new team, or clears leftAt when the user goes back to an old one', async () => {
      prisma.team.findMany.mockResolvedValue([{ id: 't1' }, { id: 't3' }]);
      await run({ teamIds: ['t1', 't3'] });
      expect(prisma.membership.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.membership.upsert.mock.calls[0][0]).toEqual({
        where: { teamId_userId: { teamId: 't3', userId: 'BS23001' } },
        create: { workspaceId: 'ws1', teamId: 't3', userId: 'BS23001' },
        update: { leftAt: null },
      });
    });
  });

  describe('saving', () => {
    it('rejects selecting Other for a standard position', async () => {
      await expect(run({ position: 'OTHER' })).rejects.toThrow(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('preserves the custom title when editing other fields', async () => {
      prisma.user.findFirst.mockResolvedValueOnce({
        pmId: PM.pmId, archivedAt: null, departureDate: null, position: 'OTHER', customPosition: 'DevOps',
      });
      await run({ position: 'OTHER' });
      const { data } = prisma.user.update.mock.calls[0][0];
      expect(data).not.toHaveProperty('position');
      expect(data).not.toHaveProperty('customPosition');
    });

    it('clears the custom title when changing to a standard position', async () => {
      prisma.user.findFirst.mockResolvedValueOnce({
        pmId: PM.pmId, archivedAt: null, departureDate: null, position: 'OTHER', customPosition: 'DevOps',
      });
      await run({ position: 'BACKEND' });
      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ position: 'BACKEND', customPosition: null });
    });

    it('empties autoFilledFields: a PM who saves Edit user has checked the user, so the incomplete mark goes (even when no field changed)', async () => {
      await run({ skillAssessmentMinutes: 30 });
      expect(prisma.user.update.mock.calls[0][0].data.autoFilledFields).toEqual([]);
      prisma.user.update.mockClear();
      await run({ name: 'Brishty Das' });
      expect(prisma.user.update.mock.calls[0][0].data.autoFilledFields).toEqual([]);
    });

    it('saves trimmed values, never touches the User ID, and returns the new profile', async () => {
      const result = await run({ skillAssessmentMinutes: 30 });
      const { where, data } = prisma.user.update.mock.calls[0][0];
      expect(where).toEqual({ userId: 'BS23001' });
      expect(data).toMatchObject({
        name: 'Brishty Das',
        email: 'brishty@bs23.test',
        position: 'FULLSTACK',
        resource: 'TRAINEE',
        attendanceMode: 'PHYSICAL',
        onboardDate: new Date('2026-11-01T00:00:00Z'),
        departureDate: new Date('2027-01-31T00:00:00Z'),
        skillAssessmentMinutes: 30,
      });
      expect(data).not.toHaveProperty('userId');
      expect(data).not.toHaveProperty('skillAssessmentMarks'); // left out = unchanged
      expect(data).not.toHaveProperty('archivedAt'); // an active user stays active
      expect(profiles.getProfile).toHaveBeenCalledWith(PM, 'BS23001');
      expect(result).toEqual({ userId: 'BS23001' });
    });

    it('does the user update and the team changes in one transaction', async () => {
      await run();
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('Central R&D details', () => {
    const detailColumns = ['expertise', 'billType', 'nonBilledSince', 'sbu', 'plannedStatus', 'experience', 'notes'];

    it('leaves every detail column alone when none is sent (left out = unchanged)', async () => {
      await run();
      const { data } = prisma.user.update.mock.calls[0][0];
      for (const column of detailColumns) expect(data).not.toHaveProperty(column);
    });

    it('saves the details exactly as written: trimmed, the date as a day, no list to choose from', async () => {
      await run({
        expertise: '  Node.js & SQL ',
        billType: ' Billed (client X) ',
        nonBilledSince: '2026-12-01',
        sbu: 'sbu 7',
        plannedStatus: '  Moves to project Y in March ',
        experience: '3y',
        notes: '  line one\nline two  ',
      });
      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({
        expertise: 'Node.js & SQL',
        billType: 'Billed (client X)',
        nonBilledSince: new Date('2026-12-01T00:00:00Z'),
        sbu: 'sbu 7',
        plannedStatus: 'Moves to project Y in March',
        experience: '3y',
        notes: 'line one\nline two',
      });
    });

    it('clears a detail with null, an empty text or spaces only (saved as null)', async () => {
      await run({ expertise: null, billType: '', sbu: '   ', plannedStatus: ' ', nonBilledSince: null, notes: '\n ' });
      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({
        expertise: null,
        billType: null,
        sbu: null,
        plannedStatus: null,
        nonBilledSince: null,
        notes: null,
      });
    });

    it('accepts a text of exactly the limit and refuses one more character, naming the field', async () => {
      await run({ expertise: 'x'.repeat(200), billType: 'x'.repeat(100), sbu: 'x'.repeat(100), plannedStatus: 'x'.repeat(100), experience: 'x'.repeat(100), notes: 'x'.repeat(2000) });
      expect(prisma.user.update).toHaveBeenCalledTimes(1);

      await expect(run({ expertise: 'x'.repeat(201) })).rejects.toThrow('Expertise must be at most 200 characters.');
      await expect(run({ billType: 'x'.repeat(101) })).rejects.toThrow('Bill Type must be at most 100 characters.');
      await expect(run({ sbu: 'x'.repeat(101) })).rejects.toThrow('SBU must be at most 100 characters.');
      await expect(run({ plannedStatus: 'x'.repeat(101) })).rejects.toThrow('Planned Status must be at most 100 characters.');
      await expect(run({ experience: 'x'.repeat(101) })).rejects.toThrow('Yrs of Experience must be at most 100 characters.');
      await expect(run({ notes: 'x'.repeat(2001) })).rejects.toThrow('Note must be at most 2000 characters.');
      expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });

    it('counts the length after trimming', async () => {
      await run({ expertise: ' '.repeat(50) + 'x'.repeat(200) + ' '.repeat(50) });
      expect(prisma.user.update.mock.calls[0][0].data.expertise).toBe('x'.repeat(200));
    });

    it('refuses a value that is not text, and a date that is not a real YYYY-MM-DD day', async () => {
      await expect(run({ billType: 5 as never })).rejects.toThrow('Bill Type must be text.');
      await expect(run({ plannedStatus: 5 as never })).rejects.toThrow('Planned Status must be text.');
      await expect(run({ notes: { a: 1 } as never })).rejects.toThrow('Note must be text.');
      await expect(run({ nonBilledSince: 20261201 as never })).rejects.toThrow('Non-Billed Date must be a date written as YYYY-MM-DD.');
      for (const bad of ['2026-02-30', '2026-13-01', '01/12/2026', '2026-1-5', 'tomorrow']) {
        await expect(run({ nonBilledSince: bad })).rejects.toThrow('Non-Billed Date must be a real date written as YYYY-MM-DD.');
      }
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('never writes a duration: an old duration text or a Duration (Days) in the request is ignored', async () => {
      await run({ duration: '6 months', durationDays: 40 } as never);
      const { data } = prisma.user.update.mock.calls[0][0];
      expect(data).not.toHaveProperty('duration');
      expect(data).not.toHaveProperty('durationDays');
    });

    it('does not write a detail for the wrong reason: a refused detail changes nothing at all', async () => {
      await expect(run({ name: 'Changed', sbu: 'x'.repeat(101) })).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('changeBilling', () => {
    const change = (billType: string | null, nonBilledSince: string | null, userId = 'BS23001') => service.changeBilling(PM, userId, { billType, nonBilledSince });

    it('says "not found" for a user of another workspace and writes nothing', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(change('Billed', null)).rejects.toThrow('User not found.');
      expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1' });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('changes ONLY the bill type and the non-billed date, as written (trimmed)', async () => {
      const result = await change('  Non-billed  ', '2026-12-15');
      const { where, data } = prisma.user.update.mock.calls[0][0];
      expect(where).toEqual({ userId: 'BS23001' });
      expect(data).toEqual({ billType: 'Non-billed', nonBilledSince: new Date('2026-12-15T00:00:00Z') });
      expect(profiles.getProfile).toHaveBeenCalledWith(PM, 'BS23001');
      expect(result).toEqual({ userId: 'BS23001' });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('clears both with null, an empty text or spaces', async () => {
      await change(null, null);
      expect(prisma.user.update.mock.calls[0][0].data).toEqual({ billType: null, nonBilledSince: null });
      await change('  ', '');
      expect(prisma.user.update.mock.calls[1][0].data).toEqual({ billType: null, nonBilledSince: null });
    });

    it('refuses a text over 100 characters, a value that is not text and a date that is not real; nothing is written', async () => {
      await expect(change('x'.repeat(101), null)).rejects.toThrow('Bill Type must be at most 100 characters.');
      await expect(change(7 as never, null)).rejects.toThrow('Bill Type must be text.');
      await expect(change('Billed', '2026-02-31')).rejects.toThrow('Non-Billed Date must be a real date written as YYYY-MM-DD.');
      await expect(change('Billed', true as never)).rejects.toThrow('Non-Billed Date must be a date written as YYYY-MM-DD.');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });
});
