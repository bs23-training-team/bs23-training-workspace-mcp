import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ARCHIVE_NOTE_MAX, ARCHIVE_REASONS, SYSTEM_FEEDBACK_PREFIX, type ArchiveUserRequest, type UserProfileResponse } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { PmActor } from './directory.actor.js';
import { UserProfileService } from './user-profile.service.js';

/** The words written into the history, one per reason. */
const REASON_TEXT: Record<ArchiveUserRequest['reason'], string> = {
  COMPLETED_TRAINING: 'Completed training',
  MOVED_TO_SBU: 'Moved to SBU',
  MOVED_TO_OTHER_SIDE: 'Moved to another side',
  LEFT_COMPANY: 'Left the company',
  OTHER: 'Other',
};

/**
 * Archive a user by hand, before the departure date (the departure-date job still archives the rest).
 *
 *  - any PM of the workspace may do it; a user of another workspace is "not found"
 *  - the reason and a note are required: the note says why
 *  - the user can no longer sign in and every request of the user is refused: E01's rule (identity/account.ts `isUserInactive`)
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
    if (!(ARCHIVE_REASONS as readonly string[]).includes(input.reason)) throw new BadRequestException('Choose a reason.');
    const note = input.note.trim();
    if (!note) throw new BadRequestException('Write a note: why is this user archived?');
    if (note.length > ARCHIVE_NOTE_MAX) throw new BadRequestException(`The note can be at most ${ARCHIVE_NOTE_MAX} characters.`);

    const user = await this.prisma.user.findFirst({
      where: { userId, workspaceId: actor.workspaceId },
      select: { archivedAt: true },
    });
    if (!user) throw new NotFoundException('User not found.');
    if (user.archivedAt) throw new ConflictException('This user is already archived.');

    const now = new Date();
    try {
      await this.prisma.$transaction(async (tx) => {
        // Conditional write: two PMs clicking at once archive once.
        const done = await tx.user.updateMany({ where: { userId, workspaceId: actor.workspaceId, archivedAt: null }, data: { archivedAt: now } });
        if (done.count === 0) throw new ConflictException('This user is already archived.');

        const latest = await tx.feedbackVersion.findFirst({ where: { userId }, orderBy: { version: 'desc' }, select: { version: true } });
        await tx.feedbackVersion.create({
          data: {
            workspaceId: actor.workspaceId,
            userId,
            authorId: actor.pmId,
            version: (latest?.version ?? 0) + 1,
            text: `${SYSTEM_FEEDBACK_PREFIX}Archived - ${REASON_TEXT[input.reason]}. ${note}`,
          },
        });
      });
    } catch (error) {
      // Two writes took the same feedback version number at the same moment.
      if ((error as { code?: string }).code === 'P2002') throw new ConflictException('The history was changed by someone else. Reload and try again.');
      throw error;
    }

    return this.profiles.getProfile(actor, userId);
  }
}
