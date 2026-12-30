// Owner: E02. Types shared by apps/api and apps/web for the directory module.
// Already re-exported from src/index.ts: do not edit that file.

import type { AutoFilledField } from './auto-filled.js';
import type { CentralRndDetailsResponse } from './central-rnd.js';

export * from './teams.js';
export * from './central-rnd.js';
export * from './profile.js';
export * from './edit.js';
export * from './archive.js';
export * from './export.js';
export * from './me.js';
export * from './search.js';
export * from './skills.js';
export * from './peers.js';
export * from './profile-parts.js';
export * from './auto-filled.js';

export const POSITIONS = ['FRONTEND', 'BACKEND', 'FULLSTACK', 'QA', 'OTHER'] as const;
export type Position = (typeof POSITIONS)[number];

export const USER_RESOURCES = ['TRAINEE', 'CENTRAL_RND', 'INDUSTRIAL_ATTACHMENT', 'SBU'] as const;
export type UserResource = (typeof USER_RESOURCES)[number];

/** Query of GET /directory/users (the All Users list). Every field is optional. */
export interface UserListQuery {
  /** Matches the name or the User ID, ignoring upper/lower case. Not the email (PRD FR-DIR-02). */
  q?: string;
  position?: Position;
  resource?: UserResource;
  /** Skill name, e.g. "React". */
  skill?: string;
  /** Central R&D filter: the bill type, written exactly (upper/lower case does not matter). */
  billType?: string;
  /** Central R&D filter: the SBU, written exactly (upper/lower case does not matter). */
  sbu?: string;
  /** Order of the list. Default `name`. Users with no value come last; the name and the User ID break ties. */
  sort?: UserListSort;
  /** Direction of `sort`. Default `asc`. */
  dir?: SortDirection;
  /** 1-based page number. */
  page?: number;
  /** Rows per page. Default 5, maximum 50. */
  pageSize?: number;
}

export const USER_LIST_SORTS = ['name', 'billType', 'sbu'] as const;
export type UserListSort = (typeof USER_LIST_SORTS)[number];

export const SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

/** One row of the All Users list. Dates are "YYYY-MM-DD". The Central R&D details are null until a PM sets them. */
export interface UserListItem extends CentralRndDetailsResponse {
  userId: string;
  name: string;
  email: string;
  photoPath: string | null;
  position: Position;
  customPosition?: string;
  resource: UserResource;
  skills: string[];
  onboardDate: string;
  departureDate: string | null;
  /** Text of the newest RND feedback version, shown to every PM. null when there is none. Any PM of the workspace may write it. */
  latestFeedback: string | null;
  /** true when the calling PM manages this user: only then may the UI offer edit and archive. */
  managedByYou: boolean;
  /** The fields that got a default in a user upload (the user is "Incomplete" while this is not empty). Always sent by the API. */
  autoFilledFields?: AutoFilledField[];
}

export interface UserListResponse {
  items: UserListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
