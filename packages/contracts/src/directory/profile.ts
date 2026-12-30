// Owner: E02. Types of the user profile (GET /directory/users/:userId).

import type { AutoFilledField } from './auto-filled.js';
import type { CentralRndDetailsResponse } from './central-rnd.js';
import type { Position, UserResource } from './index.js';

export const ATTENDANCE_MODES = ['PHYSICAL', 'ONLINE'] as const;
export type AttendanceMode = (typeof ATTENDANCE_MODES)[number];

export interface ProfileTeam {
  id: string;
  name: string;
}

/** One saved version of the RND feedback. Newest first in the response. */
export interface FeedbackVersionItem {
  version: number;
  text: string;
  authorId: string;
  authorName: string;
  /** ISO date-time. */
  createdAt: string;
}

/**
 * Personal information + RND feedback history of one user. Dates are "YYYY-MM-DD" unless noted.
 * The Central R&D details are null until a PM sets them (they are meant for Central R&D users).
 */
export interface UserProfileResponse extends CentralRndDetailsResponse {
  userId: string;
  name: string;
  email: string;
  photoPath: string | null;
  bio: string | null;
  position: Position;
  customPosition?: string;
  resource: UserResource;
  attendanceMode: AttendanceMode;
  onboardDate: string;
  departureDate: string | null;
  skillAssessmentMinutes: number | null;
  skillAssessmentMarks: number | null;
  skills: string[];
  /** Teams the user is in now (a team they left is not listed). */
  teams: ProfileTeam[];
  /** True while the user still has the temporary password. */
  mustChangePassword: boolean;
  /** ISO date-time when the user was archived, or null for an active user. */
  archivedAt: string | null;
  /** Always true: every PM of the workspace manages every user of it (kept so the contract does not change). */
  managedByYou: boolean;
  /** Feedback history, newest first. Every PM of the workspace sees it. */
  feedback: FeedbackVersionItem[];
  /** The fields that got a default in a user upload (the user is "Incomplete" while this is not empty). Always sent by the API. */
  autoFilledFields?: AutoFilledField[];
}
