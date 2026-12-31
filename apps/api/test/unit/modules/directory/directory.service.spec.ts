import { Test } from '@nestjs/testing';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { DirectoryService } from '../../../../src/modules/directory/directory.service.js';

const PM = { pmId: 'PM001', workspaceId: 'ws1' };

describe('DirectoryService.listUsers', () => {
  const prisma = {
    user: { count: vi.fn(), findMany: vi.fn() },
  };
  let service: DirectoryService;

  const row = (over: Record<string, unknown> = {}) => ({
    userId: 'BS23001',
    pmId: 'PM001',
    name: 'Brishty Das',
    email: 'brishty@bs23.test',
    photoPath: null,
    position: 'FULLSTACK',
    resource: 'TRAINEE',
    onboardDate: new Date('2026-09-01T00:00:00Z'),
    departureDate: null,
    expertise: null,
    billType: null,
    nonBilledSince: null,
    sbu: null,
    plannedStatus: null,
    experience: null,
    notes: null,
    autoFilledFields: [],
    userSkills: [{ skill: { name: 'SQL' } }, { skill: { name: 'React' } }],
    feedbackVersions: [{ text: 'Good progress.' }],
    ...over,
  });

  // A fixed clock: 16:00 on 30 December 2026 in Asia/Dhaka. Only Date is faked, so the async code is unchanged.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  beforeEach(async () => {
    prisma.user.count.mockReset().mockResolvedValue(1);
    prisma.user.findMany.mockReset().mockResolvedValue([row()]);
    const moduleRef = await Test.createTestingModule({
      providers: [DirectoryService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(DirectoryService);
  });

  it('lists active users of the PM workspace, not only the PM own users', async () => {
    await service.listUsers(PM, {});
    const { where } = prisma.user.findMany.mock.calls[0][0];
    expect(where).toMatchObject({ workspaceId: 'ws1', archivedAt: null });
    expect(where).not.toHaveProperty('pmId');
  });

  it('maps a row to the list item (sorted skills, date-only strings, latest feedback)', async () => {
    const result = await service.listUsers(PM, {});
    expect(result.items).toEqual([
      {
        userId: 'BS23001',
        name: 'Brishty Das',
        email: 'brishty@bs23.test',
        photoPath: null,
        position: 'FULLSTACK',
        resource: 'TRAINEE',
        skills: ['React', 'SQL'],
        onboardDate: '2026-09-01',
        departureDate: null,
        latestFeedback: 'Good progress.',
        managedByYou: true,
        expertise: null,
        billType: null,
        nonBilledSince: null,
        sbu: null,
        plannedStatus: null,
        durationDays: null,
        experience: null,
        notes: null,
        autoFilledFields: [],
      },
    ]);
  });

  it('lists the fields a user upload filled with a default (the incomplete mark), and asks the database for them', async () => {
    prisma.user.findMany.mockResolvedValue([row({ autoFilledFields: ['position', 'onboardDate'] })]);
    const [item] = (await service.listUsers(PM, {})).items;
    expect(item!.autoFilledFields).toEqual(['position', 'onboardDate']);
    expect(prisma.user.findMany.mock.calls[0][0].select.autoFilledFields).toBe(true);
  });

  describe('Central R&D details', () => {
    it('returns the seven details of each user, the date as YYYY-MM-DD, and asks the database for those columns', async () => {
      prisma.user.findMany.mockResolvedValue([
        row({
          resource: 'CENTRAL_RND',
          expertise: 'Node.js, SQL',
          billType: 'Billed',
          nonBilledSince: new Date('2026-12-01T00:00:00Z'),
          sbu: 'SBU 7',
          plannedStatus: 'Moves to project Y in March',
          experience: '3 years',
          notes: 'Free from January.',
        }),
      ]);
      const [item] = (await service.listUsers(PM, {})).items;
      expect(item).toMatchObject({
        expertise: 'Node.js, SQL',
        billType: 'Billed',
        nonBilledSince: '2026-12-01',
        sbu: 'SBU 7',
        plannedStatus: 'Moves to project Y in March',
        durationDays: 29,
        experience: '3 years',
        notes: 'Free from January.',
      });
      const select = prisma.user.findMany.mock.calls[0][0].select;
      for (const column of ['expertise', 'billType', 'nonBilledSince', 'sbu', 'plannedStatus', 'experience', 'notes']) {
        expect(select[column]).toBe(true);
      }
      // Duration (Days) is calculated from nonBilledSince: there is no column to read
      expect(select).not.toHaveProperty('duration');
      expect(select).not.toHaveProperty('durationDays');
    });

    it('calculates Duration (Days) for every row from the non-billed date to today in Asia/Dhaka: 0 for today, 16 for 16 days back, null for no date or a future date', async () => {
      const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
      prisma.user.findMany.mockResolvedValue([
        row({ userId: 'BS1', nonBilledSince: day('2026-12-30') }),
        row({ userId: 'BS2', nonBilledSince: day('2026-12-14') }),
        row({ userId: 'BS3', nonBilledSince: null }),
        row({ userId: 'BS4', nonBilledSince: day('2026-12-31') }),
      ]);
      const items = (await service.listUsers(PM, {})).items;
      expect(items.map((i) => [i.userId, i.nonBilledSince, i.durationDays])).toEqual([
        ['BS1', '2026-12-30', 0],
        ['BS2', '2026-12-14', 16],
        ['BS3', null, null],
        ['BS4', '2026-12-31', null],
      ]);
    });

    it('does not accept a sort by Duration (Days): it is not stored, so it is not a sort key', async () => {
      await service.listUsers(PM, { sort: 'durationDays' as never });
      const { orderBy } = prisma.user.findMany.mock.calls[0][0];
      expect(JSON.stringify(orderBy)).not.toContain('duration');
    });

    it('filters by bill type and SBU: the value as written, trimmed, case does not matter, a blank value is no filter', async () => {
      await service.listUsers(PM, { resource: 'CENTRAL_RND', billType: '  Non-billed ', sbu: 'sbu 7' });
      const { where } = prisma.user.findMany.mock.calls[0][0];
      expect(where).toMatchObject({
        workspaceId: 'ws1',
        archivedAt: null,
        resource: 'CENTRAL_RND',
        billType: { equals: 'Non-billed', mode: 'insensitive' },
        sbu: { equals: 'sbu 7', mode: 'insensitive' },
      });

      prisma.user.findMany.mockClear();
      await service.listUsers(PM, { billType: '   ', sbu: '' });
      const blank = prisma.user.findMany.mock.calls[0][0].where;
      expect(blank).not.toHaveProperty('billType');
      expect(blank).not.toHaveProperty('sbu');
    });

    it('escapes _, % and \\ in the filters: the database compares case-insensitively with ILIKE, where they are wildcards', async () => {
      await service.listUsers(PM, { billType: 'Non_billed', sbu: '100%' });
      expect(prisma.user.findMany.mock.calls[0][0].where).toMatchObject({
        billType: { equals: 'Non\\_billed', mode: 'insensitive' },
        sbu: { equals: '100\\%', mode: 'insensitive' },
      });
    });

    it('sorts by name by default and the User ID breaks ties', async () => {
      await service.listUsers(PM, {});
      expect(prisma.user.findMany.mock.calls[0][0].orderBy).toEqual([{ name: 'asc' }, { userId: 'asc' }]);
      prisma.user.findMany.mockClear();
      await service.listUsers(PM, { sort: 'name', dir: 'desc' });
      expect(prisma.user.findMany.mock.calls[0][0].orderBy).toEqual([{ name: 'desc' }, { userId: 'asc' }]);
    });

    it.each(['billType', 'sbu'] as const)('sorts by %s with empty values last in both directions; name and User ID keep paging stable', async (sort) => {
      await service.listUsers(PM, { sort });
      expect(prisma.user.findMany.mock.calls[0][0].orderBy).toEqual([{ [sort]: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }, { userId: 'asc' }]);
      prisma.user.findMany.mockClear();
      await service.listUsers(PM, { sort, dir: 'desc' });
      expect(prisma.user.findMany.mock.calls[0][0].orderBy).toEqual([{ [sort]: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }, { userId: 'asc' }]);
    });
  });

  describe('centralRndValues', () => {
    it('asks only for active Central R&D users of the PM workspace and for non-null values', async () => {
      prisma.user.findMany.mockResolvedValue([]);
      await service.centralRndValues(PM);
      expect(prisma.user.findMany).toHaveBeenCalledTimes(2);
      const [bill, sbu] = prisma.user.findMany.mock.calls.map((c) => c[0]);
      expect(bill).toMatchObject({ where: { workspaceId: 'ws1', resource: 'CENTRAL_RND', archivedAt: null, billType: { not: null } }, distinct: ['billType'] });
      expect(sbu).toMatchObject({ where: { workspaceId: 'ws1', resource: 'CENTRAL_RND', archivedAt: null, sbu: { not: null } }, distinct: ['sbu'] });
    });

    it('returns the distinct values without empty ones, sorted without regard to case', async () => {
      prisma.user.findMany
        .mockResolvedValueOnce([{ billType: 'non-billed' }, { billType: 'Billed' }, { billType: '' }, { billType: null }, { billType: 'Billed' }])
        .mockResolvedValueOnce([{ sbu: 'SBU 9' }, { sbu: 'SBU 10' }, { sbu: '   ' }]);
      await expect(service.centralRndValues(PM)).resolves.toEqual({
        billTypes: ['Billed', 'non-billed'],
        sbus: ['SBU 10', 'SBU 9'],
      });
    });

    it('returns empty lists when nobody has a value', async () => {
      prisma.user.findMany.mockResolvedValue([]);
      await expect(service.centralRndValues(PM)).resolves.toEqual({ billTypes: [], sbus: [] });
    });
  });

  it('shows the feedback of every user to every PM, and says managedByYou: true also for another PM\'s user', async () => {
    prisma.user.findMany.mockResolvedValue([row({ pmId: 'PM002' }), row({ userId: 'BS23002' })]);
    const { items } = await service.listUsers(PM, {});
    expect(items[0]).toMatchObject({ userId: 'BS23001', latestFeedback: 'Good progress.', managedByYou: true });
    expect(items[1]).toMatchObject({ userId: 'BS23002', latestFeedback: 'Good progress.', managedByYou: true });
  });

  it('returns null feedback and a date-only departure when present', async () => {
    prisma.user.findMany.mockResolvedValue([
      row({ departureDate: new Date('2026-12-01T00:00:00Z'), feedbackVersions: [] }),
    ]);
    const [item] = (await service.listUsers(PM, {})).items;
    expect(item?.latestFeedback).toBeNull();
    expect(item?.departureDate).toBe('2026-12-01');
  });

  it('uses 5 rows per page by default and caps the page size at 50', async () => {
    prisma.user.count.mockResolvedValue(12);
    const first = await service.listUsers(PM, {});
    expect(first).toMatchObject({ pageSize: 5, totalPages: 3, page: 1 });
    expect(prisma.user.findMany.mock.calls[0][0]).toMatchObject({ skip: 0, take: 5 });

    const big = await service.listUsers(PM, { pageSize: 500 });
    expect(big.pageSize).toBe(50);
  });

  it('shows the last page when the page number is past the end', async () => {
    prisma.user.count.mockResolvedValue(12);
    const result = await service.listUsers(PM, { page: 99 });
    expect(result.page).toBe(3);
    expect(prisma.user.findMany.mock.calls[0][0]).toMatchObject({ skip: 10, take: 5 });
  });

  it('returns one empty page when nothing matches', async () => {
    prisma.user.count.mockResolvedValue(0);
    prisma.user.findMany.mockResolvedValue([]);
    const result = await service.listUsers(PM, { q: 'zzz' });
    expect(result).toMatchObject({ items: [], total: 0, page: 1, totalPages: 1 });
  });

  it('applies the position, resource, skill and search filters', async () => {
    await service.listUsers(PM, {
      position: 'QA',
      resource: 'SBU',
      skill: 'React',
      q: '  bris ',
    });
    const { where } = prisma.user.findMany.mock.calls[0][0];
    expect(where).toMatchObject({
      position: 'QA',
      resource: 'SBU',
      userSkills: { some: { skill: { name: 'React' } } },
    });
    expect(where.OR).toEqual([
      { name: { contains: 'bris', mode: 'insensitive' } },
      { userId: { contains: 'bris', mode: 'insensitive' } },
    ]);
  });

  it('never searches by email and reads the latest feedback of every user', async () => {
    await service.listUsers(PM, { q: 'bris' });
    const args = prisma.user.findMany.mock.calls[0][0];
    expect(JSON.stringify(args.where.OR)).not.toContain('email');
    // No filter by PM (every PM reads the same feedback); only the lines the directory wrote itself are skipped.
    expect(JSON.stringify(args.select.feedbackVersions.where)).not.toContain('pmId');
    expect(args.select.feedbackVersions.where).toEqual({ NOT: { text: { startsWith: '[System] ' } } });
  });
});
