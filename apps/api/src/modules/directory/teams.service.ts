import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { TeamListItem, TeamListResponse } from '@bs23/contracts';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { PmActor } from './directory.actor.js';

export const MAX_TEAM_NAME_LENGTH = 100;

function validatedTeamName(rawName: string): string {
  const name = rawName.trim();
  if (!name) throw new BadRequestException('Enter a team name.');
  if (name.length > MAX_TEAM_NAME_LENGTH)
    throw new BadRequestException(`Team name must be at most ${MAX_TEAM_NAME_LENGTH} characters.`);
  return name;
}

/** Rules of the Teams tab. The controller only handles HTTP. */
@Injectable()
export class TeamsService {
  constructor(private readonly prisma: PrismaService) {}

  async renameTeam(actor: PmActor, id: string, rawName: string): Promise<void> {
    const scope = { id, workspaceId: actor.workspaceId, archivedAt: null };
    const team = await this.prisma.team.findFirst({ where: scope, select: { id: true } });
    if (!team) throw new NotFoundException('Team not found.');
    const name = validatedTeamName(rawName);
    const existing = await this.prisma.team.findFirst({
      where: { workspaceId: actor.workspaceId, id: { not: id }, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) throw new ConflictException('A team with this name already exists.');
    try {
      const result = await this.prisma.team.updateMany({ where: scope, data: { name } });
      if (!result.count) throw new NotFoundException('Team not found.');
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A team with this name already exists.');
      }
      throw error;
    }
  }

  async deleteTeam(actor: PmActor, id: string): Promise<void> {
    const scope = { id, workspaceId: actor.workspaceId };
    try {
      await this.prisma.$transaction(async (tx) => {
        const team = await tx.team.findFirst({ where: scope, select: { id: true } });
        if (!team) throw new NotFoundException('Team not found.');
        await tx.membership.deleteMany({ where: { teamId: id, workspaceId: actor.workspaceId } });
        const { count } = await tx.team.deleteMany({ where: scope });
        if (!count) throw new NotFoundException('Team not found.');
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new ConflictException('This team is linked to other records and cannot be deleted.');
      }
      throw error;
    }
  }

  /**
   * Every active team of the PM's workspace (decision: every PM sees every team),
   * with its current members. Someone who left the team or an archived user is not listed.
   */
  async listTeams(actor: PmActor): Promise<TeamListResponse> {
    const { workspaceId } = actor;

    const teams = await this.prisma.team.findMany({
      where: { workspaceId, archivedAt: null },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        pmId: true,
        pm: { select: { name: true } },
        memberships: {
          where: { leftAt: null, user: { archivedAt: null } },
          orderBy: { userId: 'asc' },
          select: { user: { select: { userId: true, name: true, position: true } } },
        },
      },
    });

    const items: TeamListItem[] = teams.map((t) => ({
      id: t.id,
      name: t.name,
      pmId: t.pmId,
      pmName: t.pm.name,
      memberCount: t.memberships.length,
      members: t.memberships.map((m) => m.user),
      managedByYou: true,
    }));
    return { items };
  }

  /**
   * Creates a team. The PM who creates it is its PM: pmId always comes from the caller (req.user),
   * never from the request body. Every PM of the workspace may rename or delete any team of that workspace;
   * `pmId` only records who created it.
   */
  async createTeam(actor: PmActor, rawName: string): Promise<TeamListItem> {
    const { workspaceId } = actor;

    const name = validatedTeamName(rawName);

    // The database only blocks an exact copy; the rule is "ignoring upper/lower case".
    const existing = await this.prisma.team.findFirst({
      where: { workspaceId, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) throw new ConflictException('A team with this name already exists.');

    const team = await this.prisma.team.create({
      data: { workspaceId, name, pmId: actor.pmId },
      select: { id: true, name: true, pmId: true, pm: { select: { name: true } } },
    });
    return {
      id: team.id,
      name: team.name,
      pmId: team.pmId,
      pmName: team.pm.name,
      memberCount: 0,
      members: [],
      managedByYou: true,
    };
  }
}
