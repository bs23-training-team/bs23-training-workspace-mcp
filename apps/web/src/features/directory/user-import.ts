// Pure rules of the monthly user upload screen (DIR-18, DIR-19, DIR-20; ADR-0017, ADR-0018): which rows go in which of the four
// sections, what a cell shows (red, yellow, "Will be: ..."), what Add/Skip and Keep/Archive change, when Save is blocked, the words
// of the Save button and the exact body Save sends. No React and no API here, so every rule is tested without a browser. The API stays
// the judge: this file only shapes what the PM sees and types. A cell loses its red mark here only when it was EMPTY and is now
// filled; any other fix is checked again by the API when the rows are saved.

import {
  ARCHIVE_NOTE_MAX,
  AUTO_FILLED_FIELDS,
  USER_IMPORT_MAX_BYTES,
  type ArchiveReason,
  type AutoFilledField,
  type UserImportColumns,
  type UserImportError,
  type UserImportMissingUser,
  type UserImportMonthlyPreviewResponse,
  type UserImportPreviewRow,
  type UserImportSaveRequest,
  type UserImportSaveRow,
  type UserImportTeam,
  type UserImportValues,
  type UserImportWarning,
  type UserResource,
} from "@bs23/contracts";
import { CENTRAL_RND_FILTER, CENTRAL_RND_LABEL } from "./central-rnd";
import { MODE_LABEL, RESOURCE_LABEL } from "@/lib/utils";

/* ------------------------------- the user type of the file ------------------------------- */

/** The user types of a file, Central RND first. The PM must choose one before the file (it decides who is "not in this file"). */
export const USER_TYPE_CHOICES: readonly { value: UserResource; label: string }[] = [
  { value: "CENTRAL_RND", label: RESOURCE_LABEL.CENTRAL_RND },
  { value: "TRAINEE", label: RESOURCE_LABEL.TRAINEE },
  { value: "INDUSTRIAL_ATTACHMENT", label: RESOURCE_LABEL.INDUSTRIAL_ATTACHMENT },
  { value: "SBU", label: RESOURCE_LABEL.SBU },
];

export const USER_TYPE_HINT = "Users of this type who are not in the file will be listed, so you can keep or archive them.";

/** The user type a select value stands for, or null for "not chosen yet". */
export const userTypeOf = (value: string): UserResource | null => USER_TYPE_CHOICES.find((choice) => choice.value === value)?.value ?? null;

/* ------------------------------- the upload day ------------------------------- */

/** The organisation's day (the API names the upload day in this zone, so "Will be: <upload day>" is the date the user really gets). */
export const UPLOAD_TIME_ZONE = "Asia/Dhaka";

/** "YYYY-MM-DD" of `now` in Dhaka. */
export function uploadDay(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: UPLOAD_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDay = (value: string): boolean => ISO_DAY.test(value);

/** "2026-12-30" → "30/12/2026". Anything that is not a day stays as it is. */
export function dmy(iso: string): string {
  return ISO_DAY.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso;
}

/* ------------------------------- the columns ------------------------------- */

/** The columns of the table, in the order of the PM's file. A position called Other keeps its name in the Position column. */
export const COLUMN_FIELDS = [
  "userId",
  "name",
  "email",
  "position",
  "attendanceMode",
  "resource",
  "onboardDate",
  "departureDate",
  "teams",
  "expertise",
  "billType",
  "nonBilledSince",
  "sbu",
  "plannedStatus",
  "experience",
  "notes",
] as const;
export type ColumnField = (typeof COLUMN_FIELDS)[number];
/** A column with a text value (everything but Teams). */
export type TextField = Exclude<ColumnField, "teams">;
/** A cell of a row: a column, the name of an Other position, or the row as a whole. */
export type CellKey = ColumnField | "customPosition" | "row";

/** The headings as the PM's file writes them. */
export const FIELD_LABEL: Record<ColumnField, string> = {
  userId: "Employee ID",
  name: "Employee Name",
  email: "Email",
  position: "Position",
  attendanceMode: "Attendance Mode",
  resource: "User Type",
  onboardDate: "Onboarding Date",
  departureDate: "Departure Date",
  teams: "Teams",
  expertise: CENTRAL_RND_LABEL.expertise,
  billType: CENTRAL_RND_LABEL.billType,
  nonBilledSince: CENTRAL_RND_LABEL.nonBilledSince,
  sbu: CENTRAL_RND_LABEL.sbu,
  plannedStatus: CENTRAL_RND_LABEL.plannedStatus,
  experience: CENTRAL_RND_LABEL.experience,
  notes: CENTRAL_RND_LABEL.notes,
};

/** What box a column is fixed with. */
export type CellKind = "text" | "date" | "position" | "attendanceMode" | "resource" | "teams";
export const CELL_KIND: Record<ColumnField, CellKind> = {
  userId: "text",
  name: "text",
  email: "text",
  position: "position",
  attendanceMode: "attendanceMode",
  resource: "resource",
  onboardDate: "date",
  departureDate: "date",
  teams: "teams",
  expertise: "text",
  billType: "text",
  nonBilledSince: "date",
  sbu: "text",
  plannedStatus: "text",
  experience: "text",
  notes: "text",
};

/** The choices of the dropdowns, named as the file and the API name them. Other is the only way to set a position that is not one of the four. */
export const POSITION_CHOICES = [
  { value: "FRONTEND", label: "Frontend" },
  { value: "BACKEND", label: "Backend" },
  { value: "FULLSTACK", label: "Full Stack" },
  { value: "QA", label: "QA" },
  { value: "OTHER", label: "Other" },
] as const;
export const ATTENDANCE_CHOICES = [
  { value: "PHYSICAL", label: MODE_LABEL.PHYSICAL },
  { value: "ONLINE", label: MODE_LABEL.ONLINE },
] as const;
export const RESOURCE_CHOICES = [
  { value: "TRAINEE", label: RESOURCE_LABEL.TRAINEE },
  { value: "CENTRAL_RND", label: RESOURCE_LABEL.CENTRAL_RND },
  { value: "INDUSTRIAL_ATTACHMENT", label: RESOURCE_LABEL.INDUSTRIAL_ATTACHMENT },
  { value: "SBU", label: RESOURCE_LABEL.SBU },
] as const;

/** The choices of a dropdown column. */
export function choicesOf(kind: CellKind): readonly { value: string; label: string }[] {
  return kind === "position" ? POSITION_CHOICES : kind === "attendanceMode" ? ATTENDANCE_CHOICES : kind === "resource" ? RESOURCE_CHOICES : [];
}

/**
 * "Fill all empty" is not offered for these: one value in several rows can only give "used more than once" (an ID, an email), and Teams is
 * never an empty required cell.
 */
const NOT_FILLABLE: readonly ColumnField[] = ["userId", "email", "teams"];

/** The columns a table of new users always has (the rest only when a row has a value, a warning or an error there). */
export const CORE_COLUMNS: readonly ColumnField[] = ["userId", "name", "email", "position", "attendanceMode", "onboardDate", "departureDate"];

/* ------------------------------- the file ------------------------------- */

export const FILE_TOO_BIG = "The file is larger than 5 MB.";
export const FILE_WRONG_TYPE = "Upload an .xlsx or .csv file.";

/** What is wrong with a chosen file before anything is sent, or "". The API checks the type, the content and the size again. */
export function fileProblem(file: { name: string; size: number }): string {
  if (!/\.(xlsx|csv)$/i.test(file.name)) return FILE_WRONG_TYPE;
  if (file.size > USER_IMPORT_MAX_BYTES) return FILE_TOO_BIG;
  return "";
}

/* ------------------------------- the draft ------------------------------- */

/** The values of a row as the boxes hold them: an empty cell is "". */
export type DraftValues = Record<TextField | "customPosition", string> & { teams: UserImportTeam[] };

export type Decision = "add" | "skip";
export type MissingChoice = "keep" | "archive";

export interface DraftRow {
  rowNumber: number;
  /** What the API decided: a new user, an existing user, or a row the system never saves. */
  action: "create" | "update" | "skip";
  /** A new user: the PM's choice (Add by default). Rows of the other actions have no choice. */
  decision: Decision;
  /** What the boxes hold now (the PM's fixes included). */
  values: DraftValues;
  /** What the API read from the file: the value, or the text of a cell it could not understand. */
  asRead: DraftValues;
  /** For an existing user: what is stored now, so the screen can show what will change. */
  current?: UserImportValues;
  /** The problems of the last answer of the API (they block a row set to Add), one message for each cell. */
  errors: Partial<Record<CellKey, string>>;
  /** The cells of `errors` that were empty when the answer came. Only such a cell loses its red mark when it is filled. */
  emptyAtAnswer: Partial<Record<CellKey, true>>;
  /** What the API treated as empty or did not apply, one message for each cell. They never block. */
  warnings: Partial<Record<CellKey, string>>;
  /** A new user: the fields that get a default when the cell stays empty. */
  autoFilled: AutoFilledField[];
}

/** An active user of this type who is not in the file, and what the PM decided for them. */
export type DraftMissing = UserImportMissingUser & { choice: MissingChoice };

/** The archive the PM chose for the missing users: one reason and one note for all of them (as the API takes it). */
export interface ArchivePlan {
  reason: ArchiveReason;
  note: string;
}

export interface ImportDraft {
  rows: DraftRow[];
  columns: UserImportColumns;
  /** The user type of the file, chosen in step 1. */
  userType: UserResource;
  /** The upload day ("YYYY-MM-DD", Dhaka): the default onboarding date, and the day in the prefilled archive note. */
  uploadedOn: string;
  missing: DraftMissing[];
  archive: ArchivePlan;
  /** The message of a 400 about an archive target, shown above the "Not in this file" section. */
  archiveError: string;
}

function valuesOf(values: UserImportValues): DraftValues {
  const text = (value: string | null) => value ?? "";
  return {
    userId: text(values.userId),
    name: text(values.name),
    email: text(values.email),
    position: text(values.position),
    customPosition: text(values.customPosition),
    attendanceMode: text(values.attendanceMode),
    resource: text(values.resource),
    onboardDate: text(values.onboardDate),
    departureDate: text(values.departureDate),
    teams: values.teams.map((team) => ({ id: team.id, name: team.name })),
    expertise: text(values.expertise),
    billType: text(values.billType),
    nonBilledSince: text(values.nonBilledSince),
    sbu: text(values.sbu),
    plannedStatus: text(values.plannedStatus),
    experience: text(values.experience),
    notes: text(values.notes),
  };
}

/** Is the cell empty? A blank text, or no team. */
export function isCellEmpty(values: DraftValues, key: CellKey): boolean {
  if (key === "row") return false;
  if (key === "teams") return values.teams.length === 0;
  return values[key].trim() === "";
}

/** The messages of a row, one for each cell (two messages for one cell are joined). */
function errorsOf(errors: readonly UserImportError[], values: DraftValues) {
  const messages: Partial<Record<CellKey, string>> = {};
  const emptyAtAnswer: Partial<Record<CellKey, true>> = {};
  for (const error of errors) {
    const key = error.field as CellKey;
    messages[key] = messages[key] ? `${messages[key]} ${error.message}` : error.message;
    if (isCellEmpty(values, key)) emptyAtAnswer[key] = true;
  }
  return { messages, emptyAtAnswer };
}

function warningsOf(warnings: readonly UserImportWarning[]) {
  const messages: Partial<Record<CellKey, string>> = {};
  for (const warning of warnings) {
    const key = warning.field as CellKey;
    messages[key] = messages[key] ? `${messages[key]} ${warning.message}` : warning.message;
  }
  return messages;
}

function rowOf(row: UserImportPreviewRow): DraftRow {
  const values = valuesOf(row.values);
  const { messages, emptyAtAnswer } = errorsOf(row.errors, values);
  return {
    rowNumber: row.rowNumber,
    action: row.action,
    decision: "add",
    values,
    asRead: valuesOf(row.values),
    current: row.current,
    errors: messages,
    emptyAtAnswer,
    warnings: warningsOf(row.warnings ?? []),
    autoFilled: row.autoFilled ?? [],
  };
}

/** The note an archive starts with: where the PM can read why these users are archived. The PM may change it. */
export const archiveNoteOf = (userType: UserResource, uploadedOn: string): string => `Not in the ${RESOURCE_LABEL[userType]} file uploaded on ${dmy(uploadedOn)}.`;

/** The draft of step 2: the rows of the preview (each new user set to Add, each missing user set to Keep), ready to be fixed. */
export function draftOf(answer: UserImportMonthlyPreviewResponse, userType: UserResource, uploadedOn: string = uploadDay()): ImportDraft {
  return {
    rows: answer.rows.map(rowOf),
    columns: answer.columns,
    userType,
    uploadedOn,
    missing: (answer.missing ?? []).map((user) => ({ ...user, choice: "keep" })),
    archive: { reason: "COMPLETED_TRAINING", note: archiveNoteOf(userType, uploadedOn) },
    archiveError: "",
  };
}

/* ------------------------------- the four sections ------------------------------- */

export const newRows = (draft: ImportDraft): DraftRow[] => draft.rows.filter((row) => row.action === "create");
export const existingRows = (draft: ImportDraft): DraftRow[] => draft.rows.filter((row) => row.action === "update");
export const systemSkippedRows = (draft: ImportDraft): DraftRow[] => draft.rows.filter((row) => row.action === "skip");

/** A new user set to Add: the only kind of row the API checks and whose problems block it. */
export const isAdded = (row: DraftRow): boolean => row.action === "create" && row.decision === "add";

/** Why the system skips a row: the warnings it gave ("Employee ID is missing. This row is skipped."). */
export function skipReasonOf(row: DraftRow): string {
  const text = Object.values(row.warnings).join(" ");
  return text || "The system does not save this row.";
}

/* ------------------------------- what a cell shows ------------------------------- */

/** Does the value of this cell count? An unreadable date or choice, and the position Other without a name, count as empty (the default is used). */
export function isUsable(values: DraftValues, field: ColumnField): boolean {
  if (field === "teams") return values.teams.length > 0;
  const value = values[field].trim();
  if (value === "") return false;
  const kind = CELL_KIND[field];
  if (kind === "date") return ISO_DAY.test(value);
  if (kind === "position") return value === "OTHER" ? values.customPosition.trim() !== "" : POSITION_CHOICES.some((choice) => choice.value === value);
  if (kind === "attendanceMode" || kind === "resource") return choicesOf(kind).some((choice) => choice.value === value);
  return true;
}

/** Is the cell marked red? It has a problem, unless it was empty and the PM has filled it since. */
export function isRed(row: DraftRow, key: CellKey): boolean {
  if (!row.errors[key]) return false;
  return !(row.emptyAtAnswer[key] && !isCellEmpty(row.values, key));
}

/** The cell of a new user will get a default: the API listed it, and it is still empty (or unreadable). */
export function isDefaulted(row: DraftRow, field: ColumnField): boolean {
  return isAdded(row) && (AUTO_FILLED_FIELDS as readonly string[]).includes(field) && row.autoFilled.includes(field as AutoFilledField) && !isUsable(row.values, field);
}

/** "Will be: ..." for a cell that gets a default. */
export function defaultOf(field: AutoFilledField, uploadedOn: string): string {
  if (field === "position") return "Other (Not set)";
  if (field === "attendanceMode") return MODE_LABEL.PHYSICAL;
  return dmy(uploadedOn);
}

function sameAsRead(row: DraftRow, key: CellKey): boolean {
  if (key === "row") return true;
  if (key === "teams") return row.values.teams.map((team) => team.id).join(",") === row.asRead.teams.map((team) => team.id).join(",");
  return row.values[key] === row.asRead[key];
}

/** The API warned about this cell and the PM has not changed it since. */
export function isWarned(row: DraftRow, key: CellKey): boolean {
  return isAdded(row) && Boolean(row.warnings[key]) && sameAsRead(row, key);
}

/** Is the cell yellow? It has a warning, or it will get a default, and it is not red. */
export function isYellow(row: DraftRow, field: ColumnField): boolean {
  return isAdded(row) && !isRed(row, field) && (isWarned(row, field) || isDefaulted(row, field));
}

/** A cell has a box (to fix or fill it) when the API found anything in it: a problem, a warning or a default. The box stays while the PM types. */
export function hasIssue(row: DraftRow, field: ColumnField): boolean {
  if (row.action !== "create") return false;
  return Boolean(row.errors[field]) || Boolean(row.warnings[field]) || (field === "position" && Boolean(row.errors.customPosition)) || row.autoFilled.includes(field as AutoFilledField);
}

/** The columns a table of new users shows: the core ones, and any other column that has a value, a problem or a warning in a new row. */
export function newUserColumns(draft: ImportDraft): ColumnField[] {
  const rows = newRows(draft);
  return COLUMN_FIELDS.filter((field) => CORE_COLUMNS.includes(field) || rows.some((row) => !isCellEmpty(row.values, field) || row.errors[field] || row.warnings[field]));
}

/* ------------------------------- what blocks Save ------------------------------- */

/** The user type a new row will get: the row's own when the API could read it, otherwise the user type of the file. */
const userTypeOfRow = (row: DraftRow, fileType: UserResource): string => (RESOURCE_CHOICES.some((choice) => choice.value === row.values.resource) ? row.values.resource : fileType);

/**
 * The cells of a row set to Add that are empty although the API needs them: Employee ID, name, email and, for a user type other than
 * Central RND, the departure date. Save waits for them. Every other problem is checked by the API when the rows are saved.
 */
export function requiredEmpty(row: DraftRow, fileType: UserResource): ColumnField[] {
  if (!isAdded(row)) return [];
  const empty: ColumnField[] = (["userId", "name", "email"] as const).filter((field) => row.values[field].trim() === "");
  if (userTypeOfRow(row, fileType) !== CENTRAL_RND_FILTER && !ISO_DAY.test(row.values.departureDate)) empty.push("departureDate");
  return empty;
}

const KEYS: readonly CellKey[] = [...COLUMN_FIELDS, "customPosition", "row"];

/** How many cells of the rows set to Add are still a problem (red, or empty and required), and how many of those are empty and must be filled before Save. */
export function problemCounts(draft: ImportDraft): { left: number; mustFill: number } {
  let left = 0;
  let mustFill = 0;
  for (const row of draft.rows) {
    if (!isAdded(row)) continue;
    const empty = requiredEmpty(row, draft.userType);
    mustFill += empty.length;
    left += KEYS.filter((key) => isRed(row, key) || empty.includes(key as ColumnField)).length;
  }
  return { left, mustFill };
}

/** The users the PM chose to archive. */
export const archiveIds = (draft: ImportDraft): string[] => draft.missing.filter((user) => user.choice === "archive").map((user) => user.userId);

/** The archive needs a note (at most ARCHIVE_NOTE_MAX characters) once at least one user is set to Archive. */
export function archiveNoteMissing(draft: ImportDraft): boolean {
  if (archiveIds(draft).length === 0) return false;
  const note = draft.archive.note.trim();
  return note === "" || note.length > ARCHIVE_NOTE_MAX;
}

/** Save waits while a row set to Add has an empty required cell, and while archives are chosen without a note. */
export const canSave = (draft: ImportDraft): boolean => draft.rows.length > 0 && problemCounts(draft).mustFill === 0 && !archiveNoteMissing(draft);

/** The words of the counter next to Save. */
export function problemsText(draft: ImportDraft): string {
  const { left, mustFill } = problemCounts(draft);
  const noteText = archiveNoteMissing(draft) ? "Write a note for the users you archive." : "";
  let text: string;
  if (left === 0) text = "No problems are marked.";
  else {
    const noun = left === 1 ? "problem" : "problems";
    text = mustFill > 0 ? `${left} ${noun} left. ${mustFill} of them must be filled in before you can save.` : `${left} ${noun} left. The cells you changed are checked again when you save.`;
  }
  return noteText ? `${text} ${noteText}` : text;
}

/* ------------------------------- the counts, and the Save button ------------------------------- */

export interface PlanCounts {
  /** New users set to Add. */
  add: number;
  /** Existing users that are updated. */
  update: number;
  /** Missing users set to Archive. */
  archive: number;
  /** New users the PM set to Skip. */
  skipChosen: number;
  /** Rows the system skips. */
  skipSystem: number;
}

export function planCounts(draft: ImportDraft): PlanCounts {
  const created = newRows(draft);
  return {
    add: created.filter((row) => row.decision === "add").length,
    update: existingRows(draft).length,
    archive: archiveIds(draft).length,
    skipChosen: created.filter((row) => row.decision === "skip").length,
    skipSystem: systemSkippedRows(draft).length,
  };
}

/** "Save: add 18, update 40, archive 2" (archive only when someone is chosen). */
export function saveLabel(draft: ImportDraft): string {
  const c = planCounts(draft);
  return `Save: add ${c.add}, update ${c.update}${c.archive > 0 ? `, archive ${c.archive}` : ""}`;
}

/** "Skipped: 2 by you, 1 by the system" shown next to Save. */
export function skipText(draft: ImportDraft): string {
  const c = planCounts(draft);
  return `Skipped: ${c.skipChosen} by you, ${c.skipSystem} by the system`;
}

/** The numbers of the summary line, counted from the rows as they are now. */
export function summaryOf(draft: ImportDraft) {
  return {
    total: draft.rows.length,
    create: newRows(draft).length,
    update: existingRows(draft).length,
    skip: systemSkippedRows(draft).length,
    missing: draft.missing.length,
  };
}

/* ------------------------------- fixing ------------------------------- */

const mapRow = (draft: ImportDraft, rowNumber: number, change: (row: DraftRow) => DraftRow): ImportDraft => ({
  ...draft,
  rows: draft.rows.map((row) => (row.rowNumber === rowNumber ? change(row) : row)),
});

/** The PM typed or chose a value in one cell (the name of an Other position counts as a cell). */
export function editCell(draft: ImportDraft, rowNumber: number, key: TextField | "customPosition", value: string): ImportDraft {
  return mapRow(draft, rowNumber, (row) => ({ ...row, values: { ...row.values, [key]: value } }));
}

/** The PM chose the teams of a row. */
export function editTeams(draft: ImportDraft, rowNumber: number, teams: UserImportTeam[]): ImportDraft {
  return mapRow(draft, rowNumber, (row) => ({ ...row, values: { ...row.values, teams } }));
}

/** Add or Skip for one new user. Another kind of row has no choice, so nothing changes. */
export function setDecision(draft: ImportDraft, rowNumber: number, decision: Decision): ImportDraft {
  return mapRow(draft, rowNumber, (row) => (row.action === "create" ? { ...row, decision } : row));
}

/** "Add all" / "Skip all": every new user, and only new users. */
export function setAllDecisions(draft: ImportDraft, decision: Decision): ImportDraft {
  return { ...draft, rows: draft.rows.map((row) => (row.action === "create" ? { ...row, decision } : row)) };
}

/** Keep or Archive for one user who is not in the file. Changing a choice clears the message of an earlier archive problem. */
export function setMissingChoice(draft: ImportDraft, userId: string, choice: MissingChoice): ImportDraft {
  return { ...draft, archiveError: "", missing: draft.missing.map((user) => (user.userId === userId ? { ...user, choice } : user)) };
}

/** "Archive all" / "Keep all". */
export function setAllMissing(draft: ImportDraft, choice: MissingChoice): ImportDraft {
  return { ...draft, archiveError: "", missing: draft.missing.map((user) => ({ ...user, choice })) };
}

export function setArchiveReason(draft: ImportDraft, reason: ArchiveReason): ImportDraft {
  return { ...draft, archiveError: "", archive: { ...draft.archive, reason } };
}

export function setArchiveNote(draft: ImportDraft, note: string): ImportDraft {
  return { ...draft, archiveError: "", archive: { ...draft.archive, note } };
}

/** The columns that have empty red cells (in rows set to Add) and can take one value for all of them, with how many cells it would fill. */
export function fillableColumns(draft: ImportDraft): { field: TextField; count: number }[] {
  const rows = draft.rows.filter(isAdded);
  const columns: { field: TextField; count: number }[] = [];
  for (const field of COLUMN_FIELDS) {
    if (NOT_FILLABLE.includes(field) || field === "teams") continue;
    const count = rows.filter((row) => isRed(row, field) && isCellEmpty(row.values, field)).length;
    if (count > 0) columns.push({ field, count });
  }
  return columns;
}

/**
 * "Fill all empty": puts one value into every EMPTY red cell of a column in the rows set to Add. A cell that already has a value is never
 * touched. For the position Other, the name is filled in the same cells.
 */
export function fillEmpty(draft: ImportDraft, field: TextField, value: string, customPosition = ""): ImportDraft {
  if (NOT_FILLABLE.includes(field) || value.trim() === "") return draft;
  return {
    ...draft,
    rows: draft.rows.map((row) => {
      if (!isAdded(row) || !isRed(row, field) || !isCellEmpty(row.values, field)) return row;
      const values = { ...row.values, [field]: value };
      if (field === "position" && value === "OTHER" && customPosition.trim() !== "") values.customPosition = customPosition;
      return { ...row, values };
    }),
  };
}

/* ------------------------------- saving ------------------------------- */

const SAVED_TEXT_FIELDS = ["name", "email", "attendanceMode", "resource", "onboardDate", "departureDate", "expertise", "billType", "nonBilledSince", "sbu", "plannedStatus", "experience", "notes"] as const;

/**
 * A row as the API takes it. An empty value is left out, so a row of an existing user keeps what is stored; so is a value the API could
 * not read (a date that is not a date, a choice that is not one of the choices), which would only give a warning again; the teams are
 * sent as team IDs; the name of a position is sent only with the position Other, and the position Other only with a name.
 */
function saveRowOf(row: DraftRow): UserImportSaveRow {
  const out: UserImportSaveRow = { rowNumber: row.rowNumber, userId: row.values.userId.trim() };
  if (row.action === "create") out.decision = row.decision;
  if (row.action === "create" && row.decision === "skip") return out;
  for (const field of SAVED_TEXT_FIELDS) {
    const text = row.values[field].trim();
    if (text && isUsable({ ...row.values, [field]: text }, field)) out[field] = text;
  }
  if (isUsable(row.values, "position")) {
    out.position = row.values.position.trim();
    if (out.position === "OTHER") out.customPosition = row.values.customPosition.trim();
  }
  if (row.values.teams.length > 0) out.teamIds = row.values.teams.map((team) => team.id);
  return out;
}

/** Every row as the API takes it: `decision` on each new user, the rows the system skips as they are, and the archive when someone is chosen. */
export function savePayloadOf(draft: ImportDraft): UserImportSaveRequest {
  const request: UserImportSaveRequest = { rows: draft.rows.map(saveRowOf), userType: draft.userType };
  const userIds = archiveIds(draft);
  if (userIds.length > 0) request.archive = { userIds, reason: draft.archive.reason, note: draft.archive.note.trim() };
  return request;
}

/** The problems the API sent back with a 400: they replace the red marks. A row it does not name has no problem any more; a row set to Skip was not checked, so it keeps its marks. */
export function applyRejection(draft: ImportDraft, rejected: readonly { rowNumber: number; errors: readonly UserImportError[] }[]): ImportDraft {
  const byRow = new Map(rejected.map((row) => [row.rowNumber, row.errors]));
  return {
    ...draft,
    archiveError: "",
    rows: draft.rows.map((row) => {
      if (row.action === "create" && row.decision === "skip") return row;
      const { messages, emptyAtAnswer } = errorsOf(byRow.get(row.rowNumber) ?? [], row.values);
      return { ...row, errors: messages, emptyAtAnswer };
    }),
  };
}

/** The message of a 400 about an archive target (and the reason or the note): it goes above the "Not in this file" section. */
export const isArchiveMessage = (message: string): boolean => /archiv|reason|note/i.test(message);

/** The PM's last Save refused the archive: the 400 had no rows and its message names the archive. */
export const withArchiveError = (draft: ImportDraft, message: string): ImportDraft => ({ ...draft, archiveError: message });

/* ------------------------------- the list of existing users ------------------------------- */

const textOfEnum = (kind: CellKind, value: string): string => choicesOf(kind).find((choice) => choice.value === value)?.label ?? value;

type Shape = { position: string | null; customPosition: string | null; teams: readonly UserImportTeam[] };

/** One value as a screen shows it. A position called Other shows its name; a day shows as DD/MM/YYYY. */
function shown(field: ColumnField, values: Shape): string {
  if (field === "teams") return values.teams.map((team) => team.name).join(", ");
  const raw = (values as unknown as Record<string, string | null>)[field] ?? "";
  if (field === "position" && raw === "OTHER") return values.customPosition?.trim() || "Other";
  if (CELL_KIND[field] === "date") return dmy(raw);
  return textOfEnum(CELL_KIND[field], raw);
}

/** One value of a cell as the new-users table shows it when the cell is not being fixed. */
export const shownValue = (values: DraftValues, field: ColumnField): string => shown(field, values);

export interface RowChange {
  field: ColumnField;
  label: string;
  from: string;
  to: string;
}

/** What a row of an existing user will do. */
export interface RowPlan {
  /** The fields that change, current value → new value (a team already joined is not a change; teams are only added). */
  changes: RowChange[];
  /** The fields whose cell is empty, so the saved value stays ("keep current"). */
  keeps: ColumnField[];
}

/** A field with a warning is not a change: the API does not apply it, and the warning says why ("Email not changed: used by another account"). */
export function planOf(row: DraftRow): RowPlan {
  const plan: RowPlan = { changes: [], keeps: [] };
  const current = row.current;
  if (!current) return plan;
  for (const field of COLUMN_FIELDS.filter((f) => f !== "userId")) {
    if (row.warnings[field]) continue;
    if (isCellEmpty(row.values, field)) {
      plan.keeps.push(field);
      continue;
    }
    if (field === "teams") {
      const joined = new Set(current.teams.map((team) => team.id));
      const added = row.values.teams.filter((team) => !joined.has(team.id));
      if (added.length > 0) plan.changes.push({ field, label: FIELD_LABEL[field], from: shown(field, current) || "No team", to: `adds ${added.map((team) => team.name).join(", ")}` });
      continue;
    }
    const from = shown(field, current);
    const to = shown(field, row.values);
    if (from !== to) plan.changes.push({ field, label: FIELD_LABEL[field], from: from || "Not set", to });
  }
  return plan;
}

/** Every warning of a row, with the heading of its cell. */
export function warningList(row: DraftRow): { key: string; label: string; message: string }[] {
  return (Object.entries(row.warnings) as [CellKey, string][]).map(([key, message]) => ({ key, label: key === "row" ? "Row" : key === "customPosition" ? FIELD_LABEL.position : FIELD_LABEL[key], message }));
}

/* ------------------------------- the steps ------------------------------- */

export interface ImportResultView {
  created: number;
  updated: number;
  skipped: number;
  archived: number;
  emailNotSent: { userId: string; name: string }[];
}

/** Where the dialog is. */
export type Stage =
  | { step: "choose"; error: string }
  | { step: "previewing"; fileName: string }
  | { step: "check"; draft: ImportDraft; saving: boolean; notice: string }
  | { step: "failed"; message: string }
  | ({ step: "result" } & ImportResultView);

export const startStage = (): Stage => ({ step: "choose", error: "" });

export const NOTHING_SAVED_TEXT = "Some rows still have problems. Nothing was saved.";

/** "Added 3, updated 1, skipped 2, archived 0." */
export const resultText = (r: Pick<ImportResultView, "created" | "updated" | "skipped" | "archived">) => `Added ${r.created}, updated ${r.updated}, skipped ${r.skipped}, archived ${r.archived}.`;

/** The words of the waiting state of a save. */
export const savingText = (rows: number) => `Saving ${rows} ${rows === 1 ? "row" : "rows"}. A large file can take up to a minute; keep this page open.`;

/** The dialog cannot be closed (Escape, a click outside, the corner X) while the rows are being saved. */
export const isSaving = (stage: Stage): boolean => stage.step === "check" && stage.saving;

/**
 * What closing the dialog does to the page. After a save (done or failed) the list and the Central R&D filter values are read again:
 * a save that failed on the way (the connection broke) may still have reached the server. A toast only for a save that worked.
 */
export function closeEffect(stage: Stage): { reload: boolean; toast: string } {
  if (stage.step === "result") return { reload: true, toast: resultText(stage) };
  if (stage.step === "failed") return { reload: true, toast: "" };
  return { reload: false, toast: "" };
}
