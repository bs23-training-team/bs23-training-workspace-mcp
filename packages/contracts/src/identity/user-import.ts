// Owner: E01. The user upload (an .xlsx or .csv of users), shared by apps/api and apps/web.
//
// Two steps. 1) POST /auth/accounts/imports/preview (multipart, field "file", optional field "userType") reads the file, checks every
// row and answers with every row, every problem and, with a userType, the active users of that type who are missing from the file;
// nothing is saved. 2) POST /auth/accounts/imports (JSON) checks the rows again and saves all of them in one transaction (and archives
// the users the PM chose to archive), or saves nothing. Dates are "YYYY-MM-DD". A password is never part of a request or an answer.
//
// A problem is an ERROR only when it blocks a new row that is set to be added (Employee ID, name, email, and the departure date of a
// new user who is not Central RND). Every other problem is a WARNING: the value is treated as empty, a new user gets a default
// (see AutoFilledField) and the row is still saved. Every new field below is optional, so a caller of the first version still works.

import type { ArchiveReason } from '../directory/archive.js';
import type { AutoFilledField } from '../directory/auto-filled.js';
import type { UserResource } from '../directory/index.js';

/** The largest file (and the largest JSON body of the save route), in bytes. */
export const USER_IMPORT_MAX_BYTES = 5 * 1024 * 1024;

/** The fields a row can carry, in the order the screens show them. `userId` is the Employee ID. */
const USER_IMPORT_FIELDS = [
  'userId',
  'name',
  'email',
  'position',
  'customPosition',
  'attendanceMode',
  'resource',
  'onboardDate',
  'departureDate',
  'teams',
  'expertise',
  'billType',
  'nonBilledSince',
  'sbu',
  'plannedStatus',
  'experience',
  'notes',
] as const;
export type UserImportField = (typeof USER_IMPORT_FIELDS)[number];

/** A problem in one cell. `field` is "row" for a problem that belongs to the row as a whole. */
export interface UserImportError {
  field: UserImportField | 'row';
  /** A short English sentence the PM understands, for example "Email is required.". */
  message: string;
}

/** A problem that does not block the row: the value was treated as empty, or the change was not applied. `message` says which. */
export interface UserImportWarning {
  field: UserImportField | 'row';
  message: string;
}

export interface UserImportTeam {
  id: string;
  name: string;
}

/**
 * The values of one row. A blank cell is null. When a cell could not be understood (a date that is not a date, a position that is not
 * one of the four) the text of the cell is kept as it was written and an error says what is wrong, so the PM sees what to fix.
 * Duration (Days) is calculated by the system and is never read from the file.
 */
export interface UserImportValues {
  userId: string | null;
  name: string | null;
  email: string | null;
  /** FRONTEND, BACKEND, FULLSTACK, QA or OTHER. */
  position: string | null;
  customPosition: string | null;
  /** PHYSICAL or ONLINE. */
  attendanceMode: string | null;
  /** TRAINEE, CENTRAL_RND, INDUSTRIAL_ATTACHMENT or SBU. */
  resource: string | null;
  onboardDate: string | null;
  departureDate: string | null;
  teams: UserImportTeam[];
  expertise: string | null;
  billType: string | null;
  nonBilledSince: string | null;
  sbu: string | null;
  plannedStatus: string | null;
  experience: string | null;
  notes: string | null;
  /** Only in `current`: the fields of this user that got a default in an earlier upload (the user is "Incomplete"). */
  autoFilledFields?: AutoFilledField[];
}

export interface UserImportRowResult {
  /** The row of the file (the first row after the headings is the row after the heading row). */
  rowNumber: number;
  /**
   * "update" when the Employee ID belongs to an active user of the PM's workspace, "create" for an unused ID. This is the shape the
   * screen of PR #76 was written against; since ADR-0018 the API can also send "skip" (see `UserImportPreviewRow`).
   */
  action: 'create' | 'update';
  values: UserImportValues;
  /** For an update only: what is stored now in the same fields, so the screen can show what will change. */
  current?: UserImportValues;
  /** Problems that block this row when it is set to be added. */
  errors: UserImportError[];
  /** Problems that do not block: what was treated as empty or not applied. Always sent by the API. */
  warnings?: UserImportWarning[];
  /** For a new row: the fields that get a default when the row is saved (position, attendanceMode, onboardDate). Always sent by the API. */
  autoFilled?: AutoFilledField[];
}

export interface UserImportColumns {
  /** The headings of the file that were understood, with the field each one fills. */
  matched: { heading: string; field: UserImportField }[];
  /** Headings that are not known. Their cells are ignored. */
  unknown: string[];
  /** Headings the system calculates itself (Duration, Duration (Days)). Their cells are ignored. */
  ignored: string[];
}

export interface UserImportSummary {
  total: number;
  create: number;
  update: number;
  withErrors: number;
  /** Rows that are never saved (`action` "skip"). */
  skip?: number;
  /** Rows with at least one warning. */
  withWarnings?: number;
}

/** An active user of the workspace, of the file's user type, whose Employee ID is not in the file. */
export interface UserImportMissingUser {
  userId: string;
  name: string;
  email: string;
  billType: string | null;
  sbu: string | null;
  /** "YYYY-MM-DD". */
  nonBilledSince: string | null;
}

/**
 * A row of the preview as the API sends it since ADR-0018. The same as `UserImportRowResult`, except that `action` can also be "skip":
 * the row is never saved because it has no Employee ID, it is an archived user, its ID is used by a PM or by a user of another workspace
 * (the reason is a warning), or the PM chose to skip it (`decision: "skip"` in the save). A client written before ADR-0018 knows only
 * create and update; it shows a skipped row like an update and the save leaves it out.
 */
export interface UserImportPreviewRow extends Omit<UserImportRowResult, 'action'> {
  action: UserImportRowResult['action'] | 'skip';
}

/** Answer (200) of POST /auth/accounts/imports/preview, as the screen of PR #76 reads it. Nothing is saved. */
export interface UserImportPreviewResponse {
  columns: UserImportColumns;
  rows: UserImportRowResult[];
  summary: UserImportSummary;
  /**
   * Only when the request named a `userType`: the active users of that type who are missing from the file. Nothing happens to them
   * unless the save asks for it (`archive`). Always sent by the API in that case.
   */
  missing?: UserImportMissingUser[];
}

/** What the API really answers: `UserImportPreviewResponse` whose rows can also have the action "skip". */
export interface UserImportMonthlyPreviewResponse extends Omit<UserImportPreviewResponse, 'rows'> {
  rows: UserImportPreviewRow[];
}

/**
 * One row of the body of POST /auth/accounts/imports. Only `rowNumber` and `userId` are always needed. A blank or missing value on a
 * row of an existing user keeps what is stored: an upload never clears a value. `teamIds` are teams to join; a user is never removed
 * from a team.
 */
export interface UserImportSaveRow {
  rowNumber: number;
  userId: string;
  /** "skip": do not save this row (it is not checked either). Default "add". */
  decision?: 'add' | 'skip';
  name?: string | null;
  email?: string | null;
  position?: string | null;
  customPosition?: string | null;
  attendanceMode?: string | null;
  resource?: string | null;
  onboardDate?: string | null;
  departureDate?: string | null;
  teamIds?: string[] | null;
  expertise?: string | null;
  billType?: string | null;
  nonBilledSince?: string | null;
  sbu?: string | null;
  plannedStatus?: string | null;
  experience?: string | null;
  notes?: string | null;
}

/** Users to archive in the same save, with the same reasons and note rules as Archive user. */
export interface UserImportArchive {
  /** Each must be an active user of the PM's workspace of the request's `userType`, and not in `rows`. */
  userIds: string[];
  reason: ArchiveReason;
  /** 1 to ARCHIVE_NOTE_MAX characters. */
  note: string;
}

export interface UserImportSaveRequest {
  rows: UserImportSaveRow[];
  /**
   * The user type of the file (as in the preview). An empty User Type cell of a new row then means this type; without it an empty cell
   * means Trainee. Needed when `archive` is sent.
   */
  userType?: UserResource;
  archive?: UserImportArchive;
}

/** Answer (201) of POST /auth/accounts/imports. There is no password in it. */
export interface UserImportSaveResponse {
  created: number;
  updated: number;
  /** Rows that were not saved (no Employee ID, an archived user, an ID used elsewhere, or a row the PM chose to skip). Always sent by the API. */
  skipped?: number;
  /** Users archived by `archive`. Always sent by the API. */
  archived?: number;
  /** New users whose account email was not sent. The account exists; the PM can reset the password from the user's profile. */
  emailNotSent: { userId: string; name: string }[];
}

/** Body of the 400 answer of POST /auth/accounts/imports when a row still has a problem. Nothing was saved. */
export interface UserImportRejection {
  statusCode: 400;
  error: 'Bad Request';
  message: string;
  rows: { rowNumber: number; errors: UserImportError[] }[];
}
