import { Test } from '@nestjs/testing';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { ExportService } from '../../../../src/modules/directory/export.service.js';

const PM = { pmId: 'PM001', workspaceId: 'ws1' };

describe('ExportService.exportUsers', () => {
  const prisma = { user: { findMany: vi.fn() } };
  let service: ExportService;

  // A fixed clock: 16:00 on 30 December 2026 in Asia/Dhaka. Only Date is faked.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  beforeEach(async () => {
    prisma.user.findMany.mockReset().mockResolvedValue([]);
    const moduleRef = await Test.createTestingModule({
      providers: [ExportService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(ExportService);
  });

  it('exports every active user of the workspace: no filter, no paging, no archived users', async () => {
    await service.exportUsers(PM);
    const arg = prisma.user.findMany.mock.calls[0][0];
    expect(arg.where).toEqual({ workspaceId: 'ws1', archivedAt: null });
    expect(arg).not.toHaveProperty('take');
    expect(arg).not.toHaveProperty('skip');
    expect(arg.orderBy).toEqual({ userId: 'asc' });
  });

  it('only lists teams the user is in now', async () => {
    await service.exportUsers(PM);
    const sel = prisma.user.findMany.mock.calls[0][0].select;
    expect(sel.memberships.where).toEqual({ leftAt: null, team: { archivedAt: null } });
  });

  it('returns no rows when there are no users', async () => {
    await expect(service.exportUsers(PM)).resolves.toEqual({ rows: [] });
  });

  it('maps a user to a row (sorted skills and teams, date-only dates)', async () => {
    prisma.user.findMany.mockResolvedValue([
      {
        userId: 'BS23002',
        name: 'Tanvir',
        email: 't@bs23.test',
        position: 'FRONTEND',
        resource: 'SBU',
        onboardDate: new Date('2026-09-01T00:00:00Z'),
        departureDate: null,
        expertise: null,
        billType: null,
        nonBilledSince: null,
        sbu: null,
        plannedStatus: null,
        experience: null,
        notes: null,
        userSkills: [{ skill: { name: 'React' } }, { skill: { name: 'JavaScript' } }],
        memberships: [{ team: { name: 'Beta' } }, { team: { name: 'Alpha' } }],
      },
    ]);
    const { rows } = await service.exportUsers(PM);
    expect(rows).toEqual([
      {
        userId: 'BS23002',
        name: 'Tanvir',
        email: 't@bs23.test',
        position: 'FRONTEND',
        resource: 'SBU',
        skills: ['JavaScript', 'React'],
        teams: ['Alpha', 'Beta'],
        onboardDate: '2026-09-01',
        departureDate: null,
        expertise: null,
        billType: null,
        nonBilledSince: null,
        sbu: null,
        plannedStatus: null,
        durationDays: null,
        experience: null,
        notes: null,
      },
    ]);
  });

  it('includes the seven Central R&D details in every row, the date as YYYY-MM-DD, and selects those columns', async () => {
    prisma.user.findMany.mockResolvedValue([
      {
        userId: 'BS23002',
        name: 'Tanvir',
        email: 't@bs23.test',
        position: 'FRONTEND',
        resource: 'CENTRAL_RND',
        onboardDate: new Date('2026-09-01T00:00:00Z'),
        departureDate: null,
        expertise: 'React',
        billType: 'Non-billed',
        nonBilledSince: new Date('2026-12-15T00:00:00Z'),
        sbu: 'SBU 2',
        plannedStatus: 'Planned for project Z',
        experience: '2 years',
        notes: '=1+1',
        userSkills: [],
        memberships: [],
      },
    ]);
    const { rows } = await service.exportUsers(PM);
    expect(rows[0]).toMatchObject({
      expertise: 'React',
      billType: 'Non-billed',
      nonBilledSince: '2026-12-15',
      sbu: 'SBU 2',
      plannedStatus: 'Planned for project Z',
      durationDays: 15,
      experience: '2 years',
      notes: '=1+1', // the API sends the text as written: the XLSX writes it as a plain string cell
    });
    const select = prisma.user.findMany.mock.calls[0][0].select;
    for (const column of ['expertise', 'billType', 'nonBilledSince', 'sbu', 'plannedStatus', 'experience', 'notes']) {
      expect(select[column]).toBe(true);
    }
    expect(select).not.toHaveProperty('duration');
  });

  it('calculates Duration (Days) for each row from the non-billed date to today in Asia/Dhaka (0, 16, null for no date, null for a future date)', async () => {
    const base = { name: 'N', email: 'n@bs23.test', position: 'QA', resource: 'CENTRAL_RND', onboardDate: new Date('2026-09-01T00:00:00Z'), departureDate: null, expertise: null, billType: null, sbu: null, plannedStatus: null, experience: null, notes: null, userSkills: [], memberships: [] };
    const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
    prisma.user.findMany.mockResolvedValue([
      { ...base, userId: 'BS1', nonBilledSince: day('2026-12-30') },
      { ...base, userId: 'BS2', nonBilledSince: day('2026-12-14') },
      { ...base, userId: 'BS3', nonBilledSince: null },
      { ...base, userId: 'BS4', nonBilledSince: day('2027-01-02') },
    ]);
    const { rows } = await service.exportUsers(PM);
    expect(rows.map((r) => [r.userId, r.durationDays])).toEqual([['BS1', 0], ['BS2', 16], ['BS3', null], ['BS4', null]]);
  });
});
