// Owner: E02. Types of the user's own Profile & settings page (GET and PUT /directory/me).

import type { CentralRndDetailsResponse } from './central-rnd.js';
import type { Position } from './index.js';
import type { AttendanceMode, ProfileTeam } from './profile.js';

/** Longest display name and bio of an own profile (user and PM). The API refuses more; the web form uses the same numbers. */
export const PROFILE_NAME_MAX = 100;
export const PROFILE_BIO_MAX = 1000;

/**
 * What a user sees about themself on Profile & settings (FR-PRF-01..03).
 * The user can change only `name` and `bio` (and later the photo). Everything else is managed by the PM
 * and read-only here. Password and notification settings belong to E01. Dates are "YYYY-MM-DD".
 * The Central R&D details are read-only too: a user reads them, only a PM changes them. The type of the user is not part of this answer;
 * the page knows it from the session and shows the details for a CENTRAL_RND user.
 */
export interface MyDirectoryResponse extends CentralRndDetailsResponse {
  userId: string;
  name: string;
  bio: string | null;
  photoPath: string | null;
  email: string;
  position: Position;
  attendanceMode: AttendanceMode;
  /** Teams the user is in now. */
  teams: ProfileTeam[];
  /** The "RND onboarding date". */
  onboardDate: string;
}

/** What a PM sees about themself on Settings > Account (GET and PUT /directory/pm-me). A PM changes only `name` and `bio`. */
export interface MyPmProfileResponse {
  pmId: string;
  name: string;
  bio: string | null;
  photoPath: string | null;
  email: string;
}
