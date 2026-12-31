import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '../../../../src/generated/prisma/client.js';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { MAX_TEAM_NAME_LENGTH, TeamsService } from '../../../../src/modules/directory/teams.service.js';

const PM = { pmId: 'PM001', workspaceId: 'ws1' };

describe('TeamsService', () => {
  const prisma = {
    team: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    membership: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
  };
  let service: TeamsService;

  beforeEach(async () => {
    prisma.team.findMany.mockReset().mockResolvedValue([]);
    prisma.team.findFirst.mockReset().mockResolvedValue(null);
    prisma.team.create.mockReset();
    prisma.team.updateMany.mockReset().mockResolvedValue({ count: 0 });
    prisma.team.deleteMany.mockReset().mockResolvedValue({ count: 1 });
    prisma.membership.deleteMany.mockReset().mockResolvedValue({ count: 2 });
    prisma.$transaction.mockReset().mockImplementation((run) => run(prisma));
    const moduleRef = await Test.createTestingModule({
      providers: [TeamsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(TeamsService);
  });

  describe('deleteTeam', () => {
    it('returns 409 when a sprint or meeting still references the team', async () => {
      prisma.team.findFirst.mockResolvedValueOnce({ id: 'team-1' });
      prisma.team.deleteMany.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Foreign key constraint', { code: 'P2003', clientVersion: 'test' }),
      );
      const result = service.deleteTeam(PM, 'team-1');
      await expect(result).rejects.toBeInstanceOf(ConflictException);
      await expect(result).rejects.toMatchObject({ status: 409 });
    });

    it('deletes the owned team and its membership links in one transaction', async () => {
      prisma.team.findFirst.mockResolvedValueOnce({ id: 'team-1' });
      await service.deleteTeam(PM, 'team-1');
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.membership.deleteMany).toHaveBeenCalledWith({ where: { teamId: 'team-1', workspaceId: PM.workspaceId } });
      expect(prisma.team.deleteMany).toHaveBeenCalledWith({ where: { id: 'team-1', workspaceId: PM.workspaceId } });
    });

    it('deletes a team created by another PM of the same workspace', async () => {
      prisma.team.findFirst.mockResolvedValueOnce({ id: 'team-2' });
      await service.deleteTeam(PM, 'team-2');
      expect(prisma.team.findFirst).toHaveBeenCalledWith({ where: { id: 'team-2', workspaceId: PM.workspaceId }, select: { id: true } });
      expect(prisma.team.deleteMany).toHaveBeenCalledWith({ where: { id: 'team-2', workspaceId: PM.workspaceId } });
    });

    it('is "not found" for a team of ANOTHER workspace and deletes nothing', async () => {
      prisma.team.findFirst.mockResolvedValueOnce(null);
      await expect(service.deleteTeam(PM, 'other-workspace')).rejects.toThrow(NotFoundException);
      expect(prisma.team.findFirst.mock.calls[0][0].where).toEqual({ id: 'other-workspace', workspaceId: PM.workspaceId });
      expect(prisma.membership.deleteMany).not.toHaveBeenCalled();
      expect(prisma.team.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('renameTeam', () => {
    it('returns 409 when another rename takes the name after the availability check', async () => {
      prisma.team.findFirst.mockResolvedValueOnce({ id: 'team-1' }).mockResolvedValueOnce(null);
      prisma.team.updateMany.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Duplicate team name', { code: 'P2002', clientVersion: 'test' }),
      );
      const result = service.renameTeam(PM, 'team-1', 'Taken');
      await expect(result).rejects.toBeInstanceOf(ConflictException);
      await expect(result).rejects.toMatchObject({ status: 409 });
    });

    it('updates only the name of a team of the workspace', async () => {
      prisma.team.findFirst.mockResolvedValueOnce({ id: 'team-1' });
      prisma.team.updateMany.mockResolvedValueOnce({ count: 1 });
      await service.renameTeam(PM, 'team-1', '  New name  ');
      expect(prisma.team.updateMany).toHaveBeenCalledWith({
        where: { id: 'team-1', workspaceId: PM.workspaceId, archivedAt: null },
        data: { name: 'New name' },
      });
    });

    it('rejects a duplicate name', async () => {
      prisma.team.findFirst.mockResolvedValueOnce({ id: 'team-1' }).mockResolvedValueOnce({ id: 'team-2' });
      await expect(service.renameTeam(PM, 'team-1', 'Taken')).rejects.toThrow(ConflictException);
      expect(prisma.team.updateMany).not.toHaveBeenCalled();
    });

    it('renames a team created by another PM of the same workspace', async () => {
      prisma.team.findFirst.mockResolvedValueOnce({ id: 'team-2' }).mockResolvedValueOnce(null);
      prisma.team.updateMany.mockResolvedValueOnce({ count: 1 });
      await service.renameTeam(PM, 'team-2', 'New name');
      expect(prisma.team.updateMany).toHaveBeenCalledWith({
        where: { id: 'team-2', workspaceId: PM.workspaceId, archivedAt: null },
        data: { name: 'New name' },
      });
    });

    it('is "not found" for a team of ANOTHER workspace and renames nothing', async () => {
      prisma.team.findFirst.mockResolvedValueOnce(null);
      await expect(service.renameTeam(PM, 'other-workspace', 'New name')).rejects.toThrow(NotFoundException);
      expect(prisma.team.findFirst.mock.calls[0][0].where).toEqual({ id: 'other-workspace', workspaceId: PM.workspaceId, archivedAt: null });
      expect(prisma.team.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('listTeams', () => {

    it('lists active teams of the workspace (not only the PM own teams)', async () => {
      await service.listTeams(PM);
      const arg = prisma.team.findMany.mock.calls[0][0];
      expect(arg.where).toEqual({ workspaceId: 'ws1', archivedAt: null });
    });

    it('only counts current members who are not archived', async () => {
      await service.listTeams(PM);
      const arg = prisma.team.findMany.mock.calls[0][0];
      expect(arg.select.memberships.where).toEqual({ leftAt: null, user: { archivedAt: null } });
    });

    it('maps a team with its members and member count', async () => {
      prisma.team.findMany.mockResolvedValue([
        {
          id: 't1',
          name: 'Alpha',
          pmId: 'PM001',
          pm: { name: 'Sarah Ahmed' },
          memberships: [
            { user: { userId: 'BS23001', name: 'Brishty', position: 'FULLSTACK' } },
            { user: { userId: 'BS23002', name: 'Tanvir', position: 'FRONTEND' } },
          ],
        },
      ]);
      const { items } = await service.listTeams(PM);
      expect(items).toEqual([
        {
          id: 't1',
          name: 'Alpha',
          pmId: 'PM001',
          pmName: 'Sarah Ahmed',
          memberCount: 2,
          members: [
            { userId: 'BS23001', name: 'Brishty', position: 'FULLSTACK' },
            { userId: 'BS23002', name: 'Tanvir', position: 'FRONTEND' },
          ],
          managedByYou: true,
        },
      ]);
    });

    it('says managedByYou: true also for a team created by another PM', async () => {
      prisma.team.findMany.mockResolvedValue([
        { id: 't1', name: 'Alpha', pmId: 'PM001', pm: { name: 'Sarah' }, memberships: [] },
        { id: 't2', name: 'Beta', pmId: 'PM002', pm: { name: 'Rafi' }, memberships: [] },
      ]);
      const { items } = await service.listTeams(PM);
      expect(items.map((t) => [t.id, t.managedByYou])).toEqual([
        ['t1', true],
        ['t2', true],
      ]);
    });
  });

  describe('createTeam', () => {

    it('rejects an empty or blank name', async () => {
      await expect(service.createTeam(PM, '   ')).rejects.toThrow('Enter a team name.');
      await expect(service.createTeam(PM, '')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.team.create).not.toHaveBeenCalled();
    });

    it('rejects a name that is too long', async () => {
      await expect(service.createTeam(PM, 'x'.repeat(MAX_TEAM_NAME_LENGTH + 1))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rejects a duplicate name ignoring upper/lower case', async () => {
      prisma.team.findFirst.mockResolvedValue({ id: 't1' });
      await expect(service.createTeam(PM, ' alpha ')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.team.findFirst.mock.calls[0][0].where).toEqual({
        workspaceId: 'ws1',
        name: { equals: 'alpha', mode: 'insensitive' },
      });
      expect(prisma.team.create).not.toHaveBeenCalled();
    });

    it('creates the team with the trimmed name and the creating PM', async () => {
      prisma.team.create.mockResolvedValue({ id: 't9', name: 'Delta', pmId: 'PM001', pm: { name: 'Sarah Ahmed' } });
      const result = await service.createTeam(PM, '  Delta ');
      expect(prisma.team.create.mock.calls[0][0].data).toEqual({ workspaceId: 'ws1', name: 'Delta', pmId: 'PM001' });
      expect(result).toEqual({
        id: 't9',
        name: 'Delta',
        pmId: 'PM001',
        pmName: 'Sarah Ahmed',
        memberCount: 0,
        members: [],
        managedByYou: true,
      });
    });
  });
});
