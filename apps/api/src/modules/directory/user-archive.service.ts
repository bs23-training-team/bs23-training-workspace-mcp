import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type ArchiveUserRequest, type UserProfileResponse } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { PmActor } from './directory.actor.js';
import { archiveUserInTransaction, checkArchiveInput } from './user-archive-write.js';
import { UserProfileService } from './user-profile.service.js';

/**
 * Archive a user by hand, before the departure date (the departure-date job still archives the rest).
 *
 *  - any PM of the workspace may do it; a user of another workspace is "not found"
 *  - the reason and a note are required: the note says why
 *  - the user can no longer sign in and every request of the user is refused: the identity module's rule (identity/account.ts `isUserInactive`)
 *    treats an archived user as inactive. This service writes only the `User` row, never the identity tables.
 *  - the reason and note are saved as a new version of the RND feedback history (no new table or column), written by the PM
 *  - moving the user back is Edit user, as for any archived user
 */
@Injectable()
export class UserArchiveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profiles: UserProfileService,
  ) {}

  async archiveUser(actor: PmActor, userId: string, input: ArchiveUserRequest): Promise<UserProfileResponse> {
    const { reason, note } = checkArchiveInput(input.reason, input.note);

    const user = await this.prisma.user.findFirst({
      where: { userId, workspaceId: actor.workspaceId },
      select: { archivedAt: true },
    });
    if (!user) throw new NotFoundException('User not found.');
    if (user.archivedAt) throw new ConflictException('This user is already archived.');

    try {
      // The write is shared with the user upload (user-archive-write.ts): a conditional archive, so two PMs clicking at once archive once,
      // and the reason and note as a new version of the RND feedback history, written by the PM.
      await this.prisma.$transaction((tx) => archiveUserInTransaction(tx, { workspaceId: actor.workspaceId, userId, authorId: actor.pmId, reason, note }));
    } catch (error) {
      // Two writes took the same feedback version number at the same moment.
      if ((error as { code?: string }).code === 'P2002') throw new ConflictException('The history was changed by someone else. Reload and try again.');
      throw error;
    }

    return this.profiles.getProfile(actor, userId);
  }
}
