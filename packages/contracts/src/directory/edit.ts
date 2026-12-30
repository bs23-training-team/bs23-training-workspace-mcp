// Owner: E02. Body of PUT /directory/users/:userId (Edit user). Response: UserProfileResponse.

import type { CentralRndDetailsInput } from './central-rnd.js';
import type { Position, UserResource } from './index.js';
import type { AttendanceMode } from './profile.js';

/**
 * The whole form, sent every time. The User ID never changes.
 * Dates are "YYYY-MM-DD". Teams are the teams the user is in after the save.
 * The seven Central R&D fields are optional: left out = unchanged, null (or an empty string) = cleared.
 */
export interface UpdateUserRequest extends CentralRndDetailsInput {
  name: string;
  email: string;
  position: Position;
  resource: UserResource;
  attendanceMode: AttendanceMode;
  onboardDate: string;
  /** null = no departure date. Allowed for a Central R&D user, and for any user who has none now. */
  departureDate: string | null;
  /** Whole minutes, 1 or more (no fixed maximum). Left out = unchanged. */
  skillAssessmentMinutes?: number;
  /** 1-1000. Left out = unchanged. */
  skillAssessmentMarks?: number;
  teamIds: string[];
}
