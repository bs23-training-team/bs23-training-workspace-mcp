// Types of the Archive page (GET /directory/archive).

import type { Position, UserResource } from './index.js';

/** One archived (inactive) user. Dates are "YYYY-MM-DD", except archivedAt (ISO date-time). */
export interface ArchivedUserItem {
  userId: string;
  name: string;
  email: string;
  photoPath: string | null;
  position: Position;
  resource: UserResource;
  onboardDate: string;
  departureDate: string | null;
  archivedAt: string;
  /** true when the calling PM manages this user: only then may the UI offer to move them back (Edit user). */
  managedByYou: boolean;
}

export interface ArchivedUserListResponse {
  items: ArchivedUserItem[];
}

/** Why a PM archives a user by hand (before the departure date). */
export const ARCHIVE_REASONS = ['COMPLETED_TRAINING', 'MOVED_TO_SBU', 'MOVED_TO_OTHER_SIDE', 'LEFT_COMPANY', 'OTHER'] as const;
export type ArchiveReason = (typeof ARCHIVE_REASONS)[number];

/** The longest note an archive may carry. */
export const ARCHIVE_NOTE_MAX = 500;

/**
 * Lines the directory writes into the RND feedback history by itself (archive, activate) start with this text, so the
 * list and the feedback box can skip them when they show the PM's own latest feedback.
 */
export const SYSTEM_FEEDBACK_PREFIX = '[System] ';

/** Body of POST /directory/users/:userId/archive. Both fields are required: the note says why. */
export interface ArchiveUserRequest {
  reason: ArchiveReason;
  /** 1 to 500 characters. */
  note: string;
}

/**
 * Body of POST /directory/users/:userId/activate (bring an archived user back to All Users).
 * `departureDate` ("YYYY-MM-DD", after today) is required when the user's departure date has passed or is not set.
 */
export interface ActivateUserRequest {
  departureDate?: string;
}
