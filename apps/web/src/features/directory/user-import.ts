// Pure rules of the user upload screen (DIR-18, DIR-19; ADR-0017): what the table of problem rows shows, what a fix changes, what
// "Fill all empty" does, when Save is blocked and which rows Save sends. No React and no API here, so every rule is tested without a
// browser. The API stays the judge: this file only shapes what the PM sees and types. A cell loses its red mark here only when it was
// EMPTY and is now filled; any other fix is checked again by the API when the rows are saved.

import {
  USER_IMPORT_MAX_BYTES,
  type UserImportColumns,
  type UserImportError,
  type UserImportPreviewResponse,
  type UserImportRowResult,
  type UserImportSaveRow,
  type UserImportTeam,
  type UserImportValues,
} from "@bs23/contracts";
import { CENTRAL_RND_LABEL } from "./central-rnd";
import { MODE_LABEL, RESOURCE_LABEL } from "@/lib/utils";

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

export interface DraftRow {
  rowNumber: number;
  action: "create" | "update";
  /** What the boxes hold now (the PM's fixes included). */
  values: DraftValues;
  /** What the API read from the file: the value, or the text of a cell it could not understand. */
  asRead: DraftValues;
  /** For an update: what is stored now, so the screen can show what will change. */
  current?: UserImportValues;
  /** The problems of the last answer of the API, one message for each cell. */
  errors: Partial<Record<CellKey, string>>;
  /** The cells of `errors` that were empty when the answer came. Only such a cell loses its red mark when it is filled. */
  emptyAtAnswer: Partial<Record<CellKey, true>>;
}

export interface ImportDraft {
  rows: DraftRow[];
  columns: UserImportColumns;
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

function rowOf(row: UserImportRowResult): DraftRow {
  const values = valuesOf(row.values);
  const { messages, emptyAtAnswer } = errorsOf(row.errors, values);
  return { rowNumber: row.rowNumber, action: row.action, values, asRead: valuesOf(row.values), current: row.current, errors: messages, emptyAtAnswer };
}

/** The draft of step 2: the rows of the preview, ready to be fixed. */
export function draftOf(answer: UserImportPreviewResponse): ImportDraft {
  return { rows: answer.rows.map(rowOf), columns: answer.columns };
}

/* ------------------------------- red cells ------------------------------- */

/** Is the cell marked red? It has a problem, unless it was empty and the PM has filled it since. */
export function isRed(row: DraftRow, key: CellKey): boolean {
  if (!row.errors[key]) return false;
  return !(row.emptyAtAnswer[key] && !isCellEmpty(row.values, key));
}

/** The PM chose Other for the position and has not written its name yet. The API needs the name, so Save waits for it. */
export function positionNameMissing(row: DraftRow): boolean {
  return row.values.position === "OTHER" && row.values.customPosition.trim() === "";
}

const KEYS: readonly CellKey[] = [...COLUMN_FIELDS, "customPosition", "row"];

/** The rows that have a problem in the last answer of the API. They stay in the table while the PM fixes them. */
export const problemRows = (draft: ImportDraft): DraftRow[] => draft.rows.filter((row) => Object.keys(row.errors).length > 0);

/** The columns that have a problem in at least one row (a problem in an Other position name belongs to the Position column). */
export function problemColumns(draft: ImportDraft): ColumnField[] {
  const rows = problemRows(draft);
  return COLUMN_FIELDS.filter((field) => rows.some((row) => row.errors[field] || (field === "position" && row.errors.customPosition)));
}

/** How many cells are still red, and how many of those (and Other positions without a name) are empty and must be filled before Save. */
export function problemCounts(draft: ImportDraft): { left: number; mustFill: number } {
  let left = 0;
  let mustFill = 0;
  for (const row of draft.rows) {
    let nameCounted = false;
    for (const key of KEYS) {
      if (!isRed(row, key)) continue;
      left += 1;
      if (isCellEmpty(row.values, key)) mustFill += 1;
      if (key === "customPosition") nameCounted = true;
    }
    if (positionNameMissing(row) && !nameCounted) {
      left += 1;
      mustFill += 1;
    }
  }
  return { left, mustFill };
}

/** Save waits while a red cell that must be filled is still empty. */
export const canSave = (draft: ImportDraft): boolean => draft.rows.length > 0 && problemCounts(draft).mustFill === 0;

/** The words of the counter next to Save. */
export function problemsText({ left, mustFill }: { left: number; mustFill: number }): string {
  if (left === 0) return "No problems are marked.";
  const noun = left === 1 ? "problem" : "problems";
  if (mustFill > 0) return `${left} ${noun} left. ${mustFill} of them must be filled in before you can save.`;
  return `${left} ${noun} left. The cells you changed are checked again when you save.`;
}

/** The numbers of the summary line, counted from the rows as they are now. */
export function summaryOf(draft: ImportDraft) {
  return {
    total: draft.rows.length,
    create: draft.rows.filter((row) => row.action === "create").length,
    update: draft.rows.filter((row) => row.action === "update").length,
    withErrors: problemRows(draft).length,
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

/** The columns that have empty red cells and can take one value for all of them, with how many cells it would fill. */
export function fillableColumns(draft: ImportDraft): { field: TextField; count: number }[] {
  const rows = problemRows(draft);
  const columns: { field: TextField; count: number }[] = [];
  for (const field of COLUMN_FIELDS) {
    if (NOT_FILLABLE.includes(field) || field === "teams") continue;
    const count = rows.filter((row) => isRed(row, field) && isCellEmpty(row.values, field)).length;
    if (count > 0) columns.push({ field, count });
  }
  return columns;
}

/**
 * "Fill all empty": puts one value into every EMPTY red cell of a column. A cell that already has a value is never touched. For the
 * position Other, the name is filled in the same cells.
 */
export function fillEmpty(draft: ImportDraft, field: TextField, value: string, customPosition = ""): ImportDraft {
  if (NOT_FILLABLE.includes(field) || value.trim() === "") return draft;
  return {
    ...draft,
    rows: draft.rows.map((row) => {
      if (!isRed(row, field) || !isCellEmpty(row.values, field)) return row;
      const values = { ...row.values, [field]: value };
      if (field === "position" && value === "OTHER" && customPosition.trim() !== "") values.customPosition = customPosition;
      return { ...row, values };
    }),
  };
}

/* ------------------------------- saving ------------------------------- */

const SAVED_TEXT_FIELDS = ["name", "email", "position", "attendanceMode", "resource", "onboardDate", "departureDate", "expertise", "billType", "nonBilledSince", "sbu", "plannedStatus", "experience", "notes"] as const;

/**
 * Every row (not only the fixed ones) as the API takes it. An empty value is left out, so a row of an existing user keeps what is
 * stored; the teams are sent as team IDs; the name of a position is sent only with the position Other.
 */
export function saveRowsOf(draft: ImportDraft): UserImportSaveRow[] {
  return draft.rows.map((row) => {
    const out: UserImportSaveRow = { rowNumber: row.rowNumber, userId: row.values.userId.trim() };
    for (const field of SAVED_TEXT_FIELDS) {
      const text = row.values[field].trim();
      if (text) out[field] = text;
    }
    if (row.values.position === "OTHER" && row.values.customPosition.trim()) out.customPosition = row.values.customPosition.trim();
    if (row.values.teams.length > 0) out.teamIds = row.values.teams.map((team) => team.id);
    return out;
  });
}

/** The problems the API sent back with a 400: they replace the red marks. A row it does not name has no problem any more. */
export function applyRejection(draft: ImportDraft, rejected: readonly { rowNumber: number; errors: readonly UserImportError[] }[]): ImportDraft {
  const byRow = new Map(rejected.map((row) => [row.rowNumber, row.errors]));
  return {
    ...draft,
    rows: draft.rows.map((row) => {
      const { messages, emptyAtAnswer } = errorsOf(byRow.get(row.rowNumber) ?? [], row.values);
      return { ...row, errors: messages, emptyAtAnswer };
    }),
  };
}

/* ------------------------------- the list of all rows ------------------------------- */

const textOfEnum = (kind: CellKind, value: string): string => choicesOf(kind).find((choice) => choice.value === value)?.label ?? value;

type Shape = { position: string | null; customPosition: string | null; teams: readonly UserImportTeam[] };

/** One value as a screen shows it. A position called Other shows its name. */
function shown(field: ColumnField, values: Shape): string {
  if (field === "teams") return values.teams.map((team) => team.name).join(", ");
  const raw = (values as unknown as Record<string, string | null>)[field] ?? "";
  if (field === "position" && raw === "OTHER") return values.customPosition?.trim() || "Other";
  return textOfEnum(CELL_KIND[field], raw);
}

export interface RowChange {
  field: ColumnField;
  label: string;
  from: string;
  to: string;
}

/** What a row will do, for the "All rows" list. */
export interface RowPlan {
  /** An update: the fields that change, current value → new value (a team already joined is not a change; teams are only added). */
  changes: RowChange[];
  /** An update: the fields whose cell is empty, so the saved value stays ("keeps current"). */
  keeps: ColumnField[];
  /** A new user: the filled fields. */
  filled: { field: ColumnField; label: string; value: string }[];
}

export function planOf(row: DraftRow): RowPlan {
  const plan: RowPlan = { changes: [], keeps: [], filled: [] };
  const fields = COLUMN_FIELDS.filter((field) => field !== "userId");
  if (row.action === "create" || !row.current) {
    for (const field of fields) {
      if (isCellEmpty(row.values, field)) continue;
      plan.filled.push({ field, label: FIELD_LABEL[field], value: shown(field, row.values) });
    }
    return plan;
  }
  const current = row.current;
  for (const field of fields) {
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

/* ------------------------------- the steps ------------------------------- */

export interface ImportResultView {
  created: number;
  updated: number;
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

const users = (n: number) => `${n} ${n === 1 ? "user" : "users"}`;

/** "Added 3 users, updated 1 user." */
export const resultText = (r: Pick<ImportResultView, "created" | "updated">) => `Added ${users(r.created)}, updated ${users(r.updated)}.`;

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
