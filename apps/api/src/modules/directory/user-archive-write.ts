import { ARCHIVE_NOTE_MAX, ARCHIVE_REASONS, SYSTEM_FEEDBACK_PREFIX, type ArchiveReason, type UserResource } from '@bs23/contracts';
import { BadRequestException, ConflictException } from '@nestjs/common';

import type { Prisma } from '../../generated/prisma/client.js';

/**
 * The write part of Archive user, as plain functions that take the caller's transaction client, so the same write can run inside another
 * module's transaction (the user upload archives the users a PM chose, in the same all-or-nothing save). The directory module owns this
 * code and its tests; `UserArchiveService` (one user, by hand) and the upload both call it, so the two can never write different history.
 * See docs/architecture.md, section 3.3, rule 5.
 */

/** The words written into the history, one per reason. */
const REASON_TEXT: Record<ArchiveReason, string> = {
  COMPLETED_TRAINING: 'Completed training',
  MOVED_TO_SBU: 'Moved to SBU',
  MOVED_TO_OTHER_SIDE: 'Moved to another side',
  LEFT_COMPANY: 'Left the company',
  OTHER: 'Other',
};

/** The tables the write touches. A transaction client has them; a test can give a stand-in with only these. */
export type ArchiveTx = Pick<Prisma.TransactionClient, 'user' | 'feedbackVersion'>;

/** The reason from the list and a note of 1 to ARCHIVE_NOTE_MAX characters (trimmed). 400 with the message the PM reads otherwise. */
export function checkArchiveInput(reason: unknown, note: unknown): { reason: ArchiveReason; note: string } {
  if (typeof reason !== 'string' || !(ARCHIVE_REASONS as readonly string[]).includes(reason)) throw new BadRequestException('Choose a reason.');
  const text = typeof note === 'string' ? note.trim() : '';
  if (!text) throw new BadRequestException('Write a note: why is this user archived?');
  if (text.length > ARCHIVE_NOTE_MAX) throw new BadRequestException(`The note can be at most ${ARCHIVE_NOTE_MAX} characters.`);
  return { reason: reason as ArchiveReason, note: text };
}

/**
 * Archives one active user of `workspaceId` and writes the reason and note as a new version of the RND feedback history, written by the PM
 * `authorId`. The archive is a conditional write, so two PMs (or a PM and an upload) archiving the same user at once archive once: the second
 * gets 409. `onlyResource` also requires the user to still be of that type. `reason` and `note` must have passed `checkArchiveInput`.
 * It writes only the `User` row and the history, never the identity tables.
 */
export async function archiveUserInTransaction(
  tx: ArchiveTx,
  args: { workspaceId: string; userId: string; authorId: string; reason: ArchiveReason; note: string; now?: Date; onlyResource?: UserResource },
): Promise<void> {
  const { workspaceId, userId, authorId, reason, note, onlyResource } = args;
  const done = await tx.user.updateMany({
    where: { userId, workspaceId, archivedAt: null, ...(onlyResource && { resource: onlyResource }) },
    data: { archivedAt: args.now ?? new Date() },
  });
  if (done.count === 0) {
    // From the upload (`onlyResource` set) the message names the user, because many users are archived at once.
    throw new ConflictException(onlyResource ? `${userId} is already archived or is no longer in this list.` : 'This user is already archived.');
  }

  const latest = await tx.feedbackVersion.findFirst({ where: { userId }, orderBy: { version: 'desc' }, select: { version: true } });
  await tx.feedbackVersion.create({
    data: {
      workspaceId,
      userId,
      authorId,
      version: (latest?.version ?? 0) + 1,
      text: `${SYSTEM_FEEDBACK_PREFIX}Archived - ${REASON_TEXT[reason]}. ${note}`,
    },
  });
}
