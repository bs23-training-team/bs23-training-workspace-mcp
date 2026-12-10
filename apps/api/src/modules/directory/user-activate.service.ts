import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { SYSTEM_FEEDBACK_PREFIX, type ActivateUserRequest, type UserProfileResponse } from '@bs23/contracts';
import { orgToday } from '../identity/account.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { PmActor } from './directory.actor.js';
import { checkDepartureDate } from './departure-rules.js';
import { UserProfileService } from './user-profile.service.js';

/**
 * Bring an archived user back to All Users (the "Active" button on the Archive page).
 *
 *  - any PM of the workspace may do it; a user of another workspace is "not found"
 *  - a user archived by hand before the departure date keeps that date
 *  - a user whose departure date has passed (or is not set) needs a new departure date after today, and after the
 *    onboarding date; otherwise the departure-date job would archive the user again
 *  - the activation is written into the RND feedback history, as the archiving is
 */
@Injectable()
export class UserActivateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profiles: UserProfileService,
  ) {}

  async activateUser(actor: PmActor, userId: string, input: ActivateUserRequest): Promise<UserProfileResponse> {
    const user = await this.prisma.user.findFirst({
      where: { userId, workspaceId: actor.workspaceId },
      select: { archivedAt: true, onboardDate: true, departureDate: true },
    });
    if (!user) throw new NotFoundException('User not found.');
    if (!user.archivedAt) throw new ConflictException('This user is not archived.');

    const today = orgToday().toISOString().slice(0, 10);
    const current = user.departureDate ? user.departureDate.toISOString().slice(0, 10) : null;
    const given = input.departureDate?.trim() || null;
    const departure = given ?? (current && current > today ? current : null);
    if (!departure) throw new BadRequestException('Set a new departure date after today to bring this user back.');
    checkDepartureDate(departure, user.onboardDate.toISOString().slice(0, 10), today, true);

    try {
      await this.prisma.$transaction(async (tx) => {
        // Conditional write: two PMs clicking at once activate once.
        const done = await tx.user.updateMany({
          where: { userId, workspaceId: actor.workspaceId, archivedAt: { not: null } },
          data: { archivedAt: null, departureDate: new Date(`${departure}T00:00:00Z`) },
        });
        if (done.count === 0) throw new ConflictException('This user is not archived.');
        const latest = await tx.feedbackVersion.findFirst({ where: { userId }, orderBy: { version: 'desc' }, select: { version: true } });
        await tx.feedbackVersion.create({
          data: { workspaceId: actor.workspaceId, userId, authorId: actor.pmId, version: (latest?.version ?? 0) + 1, text: `${SYSTEM_FEEDBACK_PREFIX}Activated. Departure date ${departure}.` },
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ConflictException('The history was changed by someone else. Reload and try again.');
      throw error;
    }
    return this.profiles.getProfile(actor, userId);
  }
}
