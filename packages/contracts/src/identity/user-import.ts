// Owner: E01. The user upload (an .xlsx or .csv of users), shared by apps/api and apps/web.
//
// Two steps. 1) POST /auth/accounts/imports/preview (multipart, field "file") reads the file, checks every row and answers with every
// row and every problem; nothing is saved. 2) POST /auth/accounts/imports (JSON) checks the corrected rows again and saves all of them
// in one transaction, or saves nothing. Dates are "YYYY-MM-DD". A password is never part of a request or an answer.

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
}

export interface UserImportRowResult {
  /** The row of the file (the first row after the headings is the row after the heading row). */
  rowNumber: number;
  /** "update" when the Employee ID belongs to a user of the PM's workspace, otherwise "create". */
  action: 'create' | 'update';
  values: UserImportValues;
  /** For an update only: what is stored now in the same fields, so the screen can show what will change. */
  current?: UserImportValues;
  errors: UserImportError[];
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
}

/** Answer (200) of POST /auth/accounts/imports/preview. Nothing is saved. */
export interface UserImportPreviewResponse {
  columns: UserImportColumns;
  rows: UserImportRowResult[];
  summary: UserImportSummary;
}

/**
 * One row of the body of POST /auth/accounts/imports. Only `rowNumber` and `userId` are always needed. A blank or missing value on a
 * row of an existing user keeps what is stored: an upload never clears a value. `teamIds` are teams to join; a user is never removed
 * from a team.
 */
export interface UserImportSaveRow {
  rowNumber: number;
  userId: string;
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

export interface UserImportSaveRequest {
  rows: UserImportSaveRow[];
}

/** Answer (201) of POST /auth/accounts/imports. There is no password in it. */
export interface UserImportSaveResponse {
  created: number;
  updated: number;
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
