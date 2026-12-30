import { describe, expect, it } from "vitest";
import type { UserImportColumns, UserImportError, UserImportMissingUser, UserImportMonthlyPreviewResponse, UserImportPreviewResponse, UserImportPreviewRow, UserImportRowResult, UserImportValues, UserResource } from "@bs23/contracts";
import {
  applyRejection,
  archiveIds,
  archiveNoteMissing,
  archiveNoteOf,
  canSave,
  closeEffect,
  defaultOf,
  dmy,
  draftOf,
  editCell,
  editTeams,
  existingRows,
  fileProblem,
  fillableColumns,
  fillEmpty,
  FILE_TOO_BIG,
  FILE_WRONG_TYPE,
  hasIssue,
  isAdded,
  isArchiveMessage,
  isDefaulted,
  isRed,
  isSaving,
  isUsable,
  isWarned,
  isYellow,
  newRows,
  newUserColumns,
  planCounts,
  planOf,
  problemCounts,
  problemsText,
  requiredEmpty,
  resultText,
  saveLabel,
  savePayloadOf,
  savingText,
  setAllDecisions,
  setAllMissing,
  setArchiveNote,
  setArchiveReason,
  setDecision,
  setMissingChoice,
  skipReasonOf,
  skipText,
  summaryOf,
  systemSkippedRows,
  uploadDay,
  USER_TYPE_CHOICES,
  userTypeOf,
  warningList,
  withArchiveError,
  type ImportDraft,
  type Stage,
} from "./user-import";

// Every name, email and ID here is made up.
const ALPHA = { id: "team-alpha", name: "Team Alpha" };
const BETA = { id: "team-beta", name: "Team Beta" };
const NO_COLUMNS: UserImportColumns = { matched: [], unknown: [], ignored: [] };
const UPLOADED = "2026-12-30";

function values(over: Partial<UserImportValues> = {}): UserImportValues {
  return {
    userId: "BS1001",
    name: "Test User One",
    email: "test.one@example.com",
    position: "BACKEND",
    customPosition: null,
    attendanceMode: "ONLINE",
    resource: "TRAINEE",
    onboardDate: "2026-12-01",
    departureDate: "2027-06-30",
    teams: [],
    expertise: null,
    billType: null,
    nonBilledSince: null,
    sbu: null,
    plannedStatus: null,
    experience: null,
    notes: null,
    ...over,
  };
}
function row(rowNumber: number, over: Partial<UserImportValues> = {}, errors: UserImportError[] = [], extra: Partial<UserImportPreviewRow> = {}): UserImportPreviewRow {
  return { rowNumber, action: "create", values: values(over), errors, warnings: [], autoFilled: [], ...extra };
}
const missingUser = (userId: string, over: Partial<UserImportMissingUser> = {}): UserImportMissingUser => ({ userId, name: `Missing ${userId}`, email: `${userId.toLowerCase()}@example.com`, billType: null, sbu: null, nonBilledSince: null, ...over });
const preview = (rows: UserImportPreviewRow[], missing?: UserImportMissingUser[]): UserImportMonthlyPreviewResponse => ({ columns: NO_COLUMNS, rows, summary: { total: rows.length, create: 0, update: 0, withErrors: 0 }, ...(missing ? { missing } : {}) });
const draftFor = (userType: UserResource, rows: UserImportPreviewRow[], missing?: UserImportMissingUser[]): ImportDraft => draftOf(preview(rows, missing), userType, UPLOADED);
const draft = (...rows: UserImportPreviewRow[]): ImportDraft => draftFor("TRAINEE", rows);
const find = (d: ImportDraft, rowNumber: number) => d.rows.find((r) => r.rowNumber === rowNumber)!;

/** Three new rows: a good one, one with a missing name and departure date, one with a position it could not read, a bad email and no departure date. */
function sample(): ImportDraft {
  return draft(
    row(2),
    row(3, { name: null, departureDate: null }, [
      { field: "name", message: "Name is required." },
      { field: "departureDate", message: "Departure date is required." },
    ]),
    row(4, { userId: "BS1003", position: "Data Scientist", email: "not-an-email", departureDate: null }, [
      { field: "position", message: "Choose Frontend, Backend, Full Stack or QA." },
      { field: "email", message: "Enter a valid email address." },
      { field: "departureDate", message: "Departure date is required." },
    ], { warnings: [{ field: "position", message: 'Position "Data Scientist" was not understood. The default position (Other, Not set) was used.' }], autoFilled: ["position"] }),
  );
}

describe("step 1: the user type of the file", () => {
  it("offers Central RND first, then Trainee, Industrial Attachment and SBU", () => {
    expect(USER_TYPE_CHOICES.map((c) => c.label)).toEqual(["Central RND", "Trainee", "Industrial Attachment", "SBU"]);
    expect(USER_TYPE_CHOICES.map((c) => c.value)).toEqual(["CENTRAL_RND", "TRAINEE", "INDUSTRIAL_ATTACHMENT", "SBU"]);
  });

  it("a value that is not a user type is 'not chosen'", () => {
    expect(userTypeOf("")).toBeNull();
    expect(userTypeOf("PM")).toBeNull();
    expect(userTypeOf("SBU")).toBe("SBU");
  });
});

describe("the upload day", () => {
  it("is the day in Dhaka, not the day of the browser", () => {
    expect(uploadDay(new Date("2026-12-30T10:00:00Z"))).toBe("2026-12-30");
    // 20:00 UTC is already 02:00 of the next day in Dhaka (UTC+6)
    expect(uploadDay(new Date("2026-12-30T20:00:00Z"))).toBe("2026-12-31");
  });

  it("is shown as DD/MM/YYYY", () => {
    expect(dmy("2026-12-30")).toBe("30/12/2026");
    expect(dmy("soon")).toBe("soon");
    expect(defaultOf("onboardDate", "2026-12-30")).toBe("30/12/2026");
    expect(defaultOf("position", UPLOADED)).toBe("Other (Not set)");
    expect(defaultOf("attendanceMode", UPLOADED)).toBe("Physical");
  });
});

describe("the chosen file", () => {
  it("is refused when it is over 5 MB, with the API's own sentence", () => {
    expect(fileProblem({ name: "users.xlsx", size: 5 * 1024 * 1024 + 1 })).toBe(FILE_TOO_BIG);
    expect(FILE_TOO_BIG).toBe("The file is larger than 5 MB.");
    expect(fileProblem({ name: "users.csv", size: 5 * 1024 * 1024 })).toBe("");
  });

  it("is refused when it is not an .xlsx or .csv, whatever the capitals", () => {
    expect(fileProblem({ name: "users.pdf", size: 10 })).toBe(FILE_WRONG_TYPE);
    expect(fileProblem({ name: "users.xlsx.exe", size: 10 })).toBe(FILE_WRONG_TYPE);
    expect(fileProblem({ name: "USERS.XLSX", size: 10 })).toBe("");
    expect(fileProblem({ name: "users.CSV", size: 10 })).toBe("");
  });
});

describe("the four sections", () => {
  const rows = [
    row(2),
    row(3, { userId: "BS1002", name: null }, [{ field: "name", message: "Name is required." }]),
    row(4, { userId: "BS2001" }, [], { action: "update", current: values({ userId: "BS2001" }) }),
    row(5, { userId: null, name: "Test Nobody" }, [], { action: "skip", warnings: [{ field: "userId", message: "Employee ID is missing. This row is skipped." }] }),
    row(6, { userId: "BS2002" }, [], { action: "skip", warnings: [{ field: "userId", message: "This user is archived. Activate them first. This row is skipped." }] }),
  ];
  const d = draftFor("TRAINEE", rows, [missingUser("BS3001"), missingUser("BS3002")]);

  it("new users, existing users, the users who are not in the file and the rows the system skips", () => {
    expect(newRows(d).map((r) => r.rowNumber)).toEqual([2, 3]);
    expect(existingRows(d).map((r) => r.rowNumber)).toEqual([4]);
    expect(d.missing.map((u) => u.userId)).toEqual(["BS3001", "BS3002"]);
    expect(systemSkippedRows(d).map((r) => r.rowNumber)).toEqual([5, 6]);
    expect(summaryOf(d)).toEqual({ total: 5, create: 2, update: 1, skip: 2, missing: 2 });
  });

  it("a new user starts as Add and a missing user starts as Keep", () => {
    expect(newRows(d).every((r) => r.decision === "add")).toBe(true);
    expect(d.missing.every((u) => u.choice === "keep")).toBe(true);
    expect(d.userType).toBe("TRAINEE");
  });

  it("a file asked for without a user type has nobody missing", () => {
    expect(draftFor("TRAINEE", rows).missing).toEqual([]);
  });

  it("the system says why it skips a row, in the API's own words", () => {
    expect(skipReasonOf(find(d, 5))).toBe("Employee ID is missing. This row is skipped.");
    expect(skipReasonOf(find(d, 6))).toBe("This user is archived. Activate them first. This row is skipped.");
    expect(skipReasonOf(find(draft(row(7, {}, [], { action: "skip" })), 7))).toBe("The system does not save this row.");
  });
});

describe("a red cell", () => {
  it("is red while the API's problem stands, and only in a row set to Add", () => {
    const d = sample();
    expect(isRed(find(d, 3), "name")).toBe(true);
    expect(isRed(find(d, 3), "email")).toBe(false);
    expect(isRed(find(d, 2), "name")).toBe(false);
  });

  it("an EMPTY required cell loses its red mark when it is filled, and gets it back when it is emptied again", () => {
    let d = sample();
    d = editCell(d, 3, "name", "Test User Two");
    expect(isRed(find(d, 3), "name")).toBe(false);
    expect(isRed(find(d, 3), "departureDate")).toBe(true);
    d = editCell(d, 3, "name", "   ");
    expect(isRed(find(d, 3), "name")).toBe(true);
  });

  it("a cell that had a value stays red when it is edited: only the API can say the new value is good", () => {
    let d = sample();
    d = editCell(d, 4, "email", "test.three@example.com");
    d = editCell(d, 4, "position", "BACKEND");
    expect(isRed(find(d, 4), "email")).toBe(true);
    expect(isRed(find(d, 4), "position")).toBe(true);
    expect(find(d, 4).values.email).toBe("test.three@example.com");
  });

  it("editing one row leaves every other row as it was", () => {
    const d = sample();
    const next = editCell(d, 3, "name", "Test User Two");
    expect(next.rows[0]).toBe(d.rows[0]);
    expect(next.rows[2]).toBe(d.rows[2]);
    expect(find(d, 3).values.name).toBe("");
  });

  it("the teams of a row are chosen as a list", () => {
    const d = editTeams(draft(row(2, {}, [], { warnings: [{ field: "teams", message: 'Team "Team Nowhere" was not found. It was skipped.' }] })), 2, [ALPHA, BETA]);
    expect(find(d, 2).values.teams).toEqual([ALPHA, BETA]);
  });
});

describe("a yellow cell and 'Will be: ...'", () => {
  const empties = row(2, { position: null, attendanceMode: null, onboardDate: null }, [], { autoFilled: ["position", "attendanceMode", "onboardDate"] });

  it("an empty position, attendance mode and onboarding date are yellow and will get the defaults", () => {
    const d = draft(empties);
    const r = find(d, 2);
    for (const field of ["position", "attendanceMode", "onboardDate"] as const) {
      expect(isDefaulted(r, field)).toBe(true);
      expect(isYellow(r, field)).toBe(true);
      expect(hasIssue(r, field)).toBe(true);
    }
    expect(isYellow(r, "name")).toBe(false);
    expect(isYellow(r, "email")).toBe(false);
  });

  it("filling the cell ends the default: it is no longer yellow, but its box stays while the PM types", () => {
    const d = editCell(draft(empties), 2, "attendanceMode", "ONLINE");
    expect(isDefaulted(find(d, 2), "attendanceMode")).toBe(false);
    expect(isYellow(find(d, 2), "attendanceMode")).toBe(false);
    expect(hasIssue(find(d, 2), "attendanceMode")).toBe(true);
  });

  it("a value the API could not read, and the position Other without a name, still get the default", () => {
    const unreadable = draft(row(2, { position: "Data Scientist", onboardDate: "soon" }, [], { autoFilled: ["position", "onboardDate"], warnings: [{ field: "position", message: "Position was not understood." }, { field: "onboardDate", message: "Onboarding date was not understood." }] }));
    expect(isDefaulted(find(unreadable, 2), "position")).toBe(true);
    expect(isDefaulted(find(unreadable, 2), "onboardDate")).toBe(true);
    const other = editCell(unreadable, 2, "position", "OTHER");
    expect(isDefaulted(find(other, 2), "position")).toBe(true); // Other needs a name
    expect(isUsable(find(editCell(other, 2, "customPosition", "Data Scientist"), 2).values, "position")).toBe(true);
    expect(isDefaulted(find(editCell(other, 2, "customPosition", "Data Scientist"), 2), "position")).toBe(false);
  });

  it("a warning makes the cell yellow until the PM changes it", () => {
    const d = draft(row(2, { expertise: "x".repeat(10) }, [], { warnings: [{ field: "expertise", message: "Expertise is too long. It was left empty." }] }));
    expect(isWarned(find(d, 2), "expertise")).toBe(true);
    expect(isYellow(find(d, 2), "expertise")).toBe(true);
    const edited = editCell(d, 2, "expertise", "Node.js");
    expect(isWarned(find(edited, 2), "expertise")).toBe(false);
    expect(isYellow(find(edited, 2), "expertise")).toBe(false);
    expect(hasIssue(find(edited, 2), "expertise")).toBe(true);
  });

  it("a red cell is not yellow, and a row set to Skip has no colour at all", () => {
    const d = draft(row(2, { departureDate: "soon" }, [{ field: "departureDate", message: "Departure date is required." }], { warnings: [{ field: "departureDate", message: "Departure date was not understood." }] }));
    expect(isRed(find(d, 2), "departureDate")).toBe(true);
    expect(isYellow(find(d, 2), "departureDate")).toBe(false);
    const skipped = setDecision(draft(empties), 2, "skip");
    expect(isYellow(find(skipped, 2), "position")).toBe(false);
    expect(isDefaulted(find(skipped, 2), "position")).toBe(false);
  });

  it("an existing user's row has no cell to fix", () => {
    const d = draft(row(2, {}, [], { action: "update", current: values(), warnings: [{ field: "email", message: "Email not changed: used by another account" }] }));
    expect(hasIssue(find(d, 2), "email")).toBe(false);
    expect(isYellow(find(d, 2), "email")).toBe(false);
  });
});

describe("the columns of the table of new users", () => {
  it("has the core columns always, and any other column that has a value, a warning or a problem in a new row", () => {
    const plain = draft(row(2));
    expect(newUserColumns(plain)).toEqual(["userId", "name", "email", "position", "attendanceMode", "resource", "onboardDate", "departureDate"]);
    const withExtras = draft(row(2, { sbu: "SBU 1", resource: null }), row(3, {}, [], { warnings: [{ field: "expertise", message: "Expertise is too long. It was left empty." }] }));
    expect(newUserColumns(withExtras)).toEqual(["userId", "name", "email", "position", "attendanceMode", "resource", "onboardDate", "departureDate", "expertise", "sbu"]);
  });

  it("an existing user's value does not add a column", () => {
    const d = draft(row(2), row(3, { sbu: "SBU 1", userId: "BS2001" }, [], { action: "update", current: values() }));
    expect(newUserColumns(d)).not.toContain("sbu");
  });
});

describe("Add and Skip", () => {
  const d = draftFor("TRAINEE", [row(2), row(3, { userId: "BS1002" }), row(4, { userId: "BS2001" }, [], { action: "update", current: values() }), row(5, { userId: null }, [], { action: "skip" })]);

  it("one new user is set to Skip and back to Add; no other row changes", () => {
    const skipped = setDecision(d, 3, "skip");
    expect(find(skipped, 3).decision).toBe("skip");
    expect(isAdded(find(skipped, 3))).toBe(false);
    expect(find(skipped, 2).decision).toBe("add");
    expect(skipped.rows[0]).toBe(d.rows[0]);
    expect(find(setDecision(skipped, 3, "add"), 3).decision).toBe("add");
  });

  it("Skip all and Add all change only the new users", () => {
    const all = setAllDecisions(d, "skip");
    expect(newRows(all).map((r) => r.decision)).toEqual(["skip", "skip"]);
    expect(find(all, 4)).toBe(find(d, 4));
    expect(find(all, 5)).toBe(find(d, 5));
    expect(newRows(setAllDecisions(all, "add")).map((r) => r.decision)).toEqual(["add", "add"]);
  });

  it("an existing user and a row the system skips have no choice", () => {
    expect(setDecision(d, 4, "skip")).toEqual(d);
    expect(setDecision(d, 5, "skip")).toEqual(d);
  });

  it("the Save button counts what will happen, and the skip counts sit next to it", () => {
    expect(saveLabel(d)).toBe("Save: add 2, update 1");
    expect(skipText(d)).toBe("Skipped: 0 by you, 1 by the system");
    const some = setDecision(d, 3, "skip");
    expect(saveLabel(some)).toBe("Save: add 1, update 1");
    expect(skipText(some)).toBe("Skipped: 1 by you, 1 by the system");
    expect(planCounts(some)).toEqual({ add: 1, update: 1, archive: 0, skipChosen: 1, skipSystem: 1 });
  });
});

describe("Save", () => {
  it("is blocked while a row set to Add has an empty required cell, and counts the problems left", () => {
    const d = sample();
    expect(canSave(d)).toBe(false);
    expect(problemCounts(d)).toEqual({ left: 5, mustFill: 3 });
    expect(problemsText(d)).toBe("5 problems left. 3 of them must be filled in before you can save.");
  });

  it("is open once every empty required cell is filled; the cells that were fixed are checked again by the API", () => {
    let d = sample();
    d = editCell(editCell(d, 3, "name", "Test User Two"), 3, "departureDate", "2027-06-30");
    d = editCell(d, 4, "departureDate", "2027-06-30");
    expect(problemCounts(d)).toEqual({ left: 2, mustFill: 0 });
    expect(canSave(d)).toBe(true);
    expect(problemsText(d)).toBe("2 problems left. The cells you changed are checked again when you save.");
  });

  it("says so when nothing is marked", () => {
    expect(canSave(draft(row(2)))).toBe(true);
    expect(problemsText(draft(row(2)))).toBe("No problems are marked.");
  });

  it("cannot save a file with no rows", () => {
    expect(canSave(draft())).toBe(false);
  });

  it("a row set to Skip does not block Save, and is not counted as a problem; set back to Add it blocks again", () => {
    const blocked = draft(row(2), row(3, { name: null, email: null }, [{ field: "name", message: "Name is required." }, { field: "email", message: "Email is required." }]));
    expect(canSave(blocked)).toBe(false);
    const skipped = setDecision(blocked, 3, "skip");
    expect(canSave(skipped)).toBe(true);
    expect(problemCounts(skipped)).toEqual({ left: 0, mustFill: 0 });
    expect(requiredEmpty(find(skipped, 3), "TRAINEE")).toEqual([]);
    expect(canSave(setDecision(skipped, 3, "add"))).toBe(false);
    expect(canSave(setAllDecisions(blocked, "skip"))).toBe(true);
  });

  it("an empty Employee ID, name or email blocks a row set to Add", () => {
    for (const field of ["userId", "name", "email"] as const) {
      const d = draft(row(2, { [field]: null }));
      expect(requiredEmpty(find(d, 2), "TRAINEE")).toEqual([field]);
      expect(canSave(d)).toBe(false);
      expect(canSave(editCell(d, 2, field, field === "email" ? "test.fixed@example.com" : "Fixed"))).toBe(true);
    }
  });

  it("the departure date is required for a user type other than Central RND, and for no one else", () => {
    const noDeparture = row(2, { departureDate: null, resource: null });
    expect(requiredEmpty(find(draftFor("TRAINEE", [noDeparture]), 2), "TRAINEE")).toEqual(["departureDate"]);
    expect(requiredEmpty(find(draftFor("SBU", [noDeparture]), 2), "SBU")).toEqual(["departureDate"]);
    expect(requiredEmpty(find(draftFor("INDUSTRIAL_ATTACHMENT", [noDeparture]), 2), "INDUSTRIAL_ATTACHMENT")).toEqual(["departureDate"]);
    expect(requiredEmpty(find(draftFor("CENTRAL_RND", [noDeparture]), 2), "CENTRAL_RND")).toEqual([]);
    expect(canSave(draftFor("CENTRAL_RND", [noDeparture]))).toBe(true);
    expect(canSave(draftFor("TRAINEE", [noDeparture]))).toBe(false);
  });

  it("the user type of the row itself wins when the API could read it, otherwise the one of the file", () => {
    expect(requiredEmpty(find(draftFor("CENTRAL_RND", [row(2, { departureDate: null, resource: "TRAINEE" })]), 2), "CENTRAL_RND")).toEqual(["departureDate"]);
    expect(requiredEmpty(find(draftFor("TRAINEE", [row(2, { departureDate: null, resource: "CENTRAL_RND" })]), 2), "TRAINEE")).toEqual([]);
    expect(requiredEmpty(find(draftFor("CENTRAL_RND", [row(2, { departureDate: null, resource: "Contractor" })]), 2), "CENTRAL_RND")).toEqual([]);
  });

  it("a departure date the API could not read counts as empty, so Save waits for a date", () => {
    const d = draft(row(2, { departureDate: "next year" }, [{ field: "departureDate", message: "Departure date is required." }]));
    expect(requiredEmpty(find(d, 2), "TRAINEE")).toEqual(["departureDate"]);
    expect(canSave(editCell(d, 2, "departureDate", "2027-06-30"))).toBe(true);
  });

  it("an empty position, attendance mode or onboarding date never blocks Save, nor does the position Other without a name", () => {
    const d = draft(row(2, { position: null, attendanceMode: null, onboardDate: null }, [], { autoFilled: ["position", "attendanceMode", "onboardDate"] }));
    expect(canSave(d)).toBe(true);
    expect(canSave(editCell(d, 2, "position", "OTHER"))).toBe(true);
  });
});

describe("the users who are not in the file", () => {
  const base = draftFor("CENTRAL_RND", [row(2, { resource: "CENTRAL_RND" })], [missingUser("BS3001"), missingUser("BS3002"), missingUser("BS3003")]);

  it("Keep is the default and nothing is archived until the PM chooses", () => {
    expect(archiveIds(base)).toEqual([]);
    expect(archiveNoteMissing(base)).toBe(false);
    expect(savePayloadOf(base).archive).toBeUndefined();
  });

  it("Archive one, then Keep it again; Archive all and Keep all change every user", () => {
    const one = setMissingChoice(base, "BS3002", "archive");
    expect(archiveIds(one)).toEqual(["BS3002"]);
    expect(archiveIds(setMissingChoice(one, "BS3002", "keep"))).toEqual([]);
    expect(archiveIds(setAllMissing(base, "archive"))).toEqual(["BS3001", "BS3002", "BS3003"]);
    expect(archiveIds(setAllMissing(setAllMissing(base, "archive"), "keep"))).toEqual([]);
  });

  it("the note is prefilled with the user type and the upload day, and the PM can change it", () => {
    expect(base.archive.note).toBe("Not in the Central RND file uploaded on 30/12/2026.");
    expect(archiveNoteOf("TRAINEE", "2027-01-05")).toBe("Not in the Trainee file uploaded on 05/01/2027.");
    expect(archiveNoteOf("INDUSTRIAL_ATTACHMENT", UPLOADED)).toBe("Not in the Industrial Attachment file uploaded on 30/12/2026.");
    expect(archiveNoteOf("SBU", UPLOADED)).toBe("Not in the SBU file uploaded on 30/12/2026.");
    expect(setArchiveNote(base, "Moved to another project.").archive.note).toBe("Moved to another project.");
  });

  it("Save waits for a note while at least one user is set to Archive", () => {
    const archiving = setMissingChoice(base, "BS3001", "archive");
    expect(canSave(archiving)).toBe(true);
    const noNote = setArchiveNote(archiving, "   ");
    expect(archiveNoteMissing(noNote)).toBe(true);
    expect(canSave(noNote)).toBe(false);
    expect(problemsText(noNote)).toBe("No problems are marked. Write a note for the users you archive.");
    expect(canSave(setMissingChoice(noNote, "BS3001", "keep"))).toBe(true); // no archive, so no note is needed
    expect(canSave(setArchiveNote(archiving, "x".repeat(501)))).toBe(false);
    expect(canSave(setArchiveNote(archiving, "x".repeat(500)))).toBe(true);
  });

  it("the Save button names the archive only when someone is chosen", () => {
    expect(saveLabel(base)).toBe("Save: add 1, update 0");
    expect(saveLabel(setAllMissing(base, "archive"))).toBe("Save: add 1, update 0, archive 3");
  });

  it("the message of an archive 400 is kept above the section until the PM changes a choice, the reason or the note", () => {
    const refused = withArchiveError(setMissingChoice(base, "BS3001", "archive"), "BS3001 is in the file, so it cannot be archived.");
    expect(refused.archiveError).toBe("BS3001 is in the file, so it cannot be archived.");
    expect(setMissingChoice(refused, "BS3001", "keep").archiveError).toBe("");
    expect(setArchiveReason(refused, "LEFT_COMPANY").archiveError).toBe("");
    expect(setArchiveNote(refused, "x").archiveError).toBe("");
    expect(setAllMissing(refused, "keep").archiveError).toBe("");
  });

  it("knows an archive message from another 400", () => {
    for (const message of ["BS3001 is in the file, so it cannot be archived.", "BS3009 is not an active Central RND user of this workspace, so it cannot be archived.", "Choose a reason.", "Write a note: why is this user archived?", "Choose the user type of the file before archiving users."]) {
      expect(isArchiveMessage(message)).toBe(true);
    }
    expect(isArchiveMessage("rows must contain at least 1 elements")).toBe(false);
    expect(isArchiveMessage("Cannot reach the server. Is the API running?")).toBe(false);
  });
});

describe("Fill all empty", () => {
  it("offers the columns that have empty red cells in rows set to Add, with how many, and not the ID, the email or the teams", () => {
    const d = draft(
      row(2, { userId: null, email: null, departureDate: null, name: null }, [
        { field: "userId", message: "Employee ID is required." },
        { field: "email", message: "Email is required." },
        { field: "departureDate", message: "Departure date is required." },
        { field: "name", message: "Name is required." },
      ]),
      row(3, { departureDate: null }, [{ field: "departureDate", message: "Departure date is required." }]),
      row(4, { departureDate: "soon" }, [{ field: "departureDate", message: "Enter a date as YYYY-MM-DD." }]),
    );
    expect(fillableColumns(d)).toEqual([
      { field: "name", count: 1 },
      { field: "departureDate", count: 2 },
    ]);
    // a row set to Skip is not counted
    expect(fillableColumns(setDecision(d, 3, "skip"))).toEqual([
      { field: "name", count: 1 },
      { field: "departureDate", count: 1 },
    ]);
  });

  it("fills only the EMPTY red cells of that column and never overwrites a value", () => {
    const withValue = draft(
      row(2, { departureDate: null }, [{ field: "departureDate", message: "Departure date is required." }]),
      row(3, { departureDate: "2026-01-01" }, [{ field: "departureDate", message: "Departure date must be after the onboarding date." }]),
    );
    const filled = fillEmpty(withValue, "departureDate", "2027-06-30");
    expect(find(filled, 2).values.departureDate).toBe("2027-06-30");
    expect(find(filled, 3).values.departureDate).toBe("2026-01-01");
    expect(isRed(find(filled, 2), "departureDate")).toBe(false);
  });

  it("leaves a row set to Skip and an empty cell that is not red alone", () => {
    const d = draft(
      row(2, { departureDate: null }, [{ field: "departureDate", message: "Departure date is required." }]),
      row(3, { departureDate: null }, [{ field: "departureDate", message: "Departure date is required." }]),
      row(4, { departureDate: null, name: "Test User Four" }, [{ field: "name", message: "Name is too long." }]),
    );
    const next = fillEmpty(setDecision(d, 3, "skip"), "departureDate", "2027-06-30");
    expect(find(next, 2).values.departureDate).toBe("2027-06-30");
    expect(find(next, 3).values.departureDate).toBe("");
    expect(find(next, 4).values.departureDate).toBe("");
  });

  it("fills the name of an Other position in the same cells", () => {
    const d = draft(row(2, { position: null }, [{ field: "position", message: "Position is required." }]));
    const next = fillEmpty(d, "position", "OTHER", "Data Scientist");
    expect(find(next, 2).values).toMatchObject({ position: "OTHER", customPosition: "Data Scientist" });
    expect(canSave(next)).toBe(true);
  });

  it("does nothing for an empty value, an ID or an email", () => {
    const d = sample();
    expect(fillEmpty(d, "departureDate", "  ")).toBe(d);
    expect(fillEmpty(d, "userId", "BS9999")).toBe(d);
    expect(fillEmpty(d, "email", "test.same@example.com")).toBe(d);
  });
});

describe("the body Save sends", () => {
  it("sends every row with the user type; each new user has its decision, an existing user has none, a row the system skips goes as it is", () => {
    const d = editCell(
      draft(
        row(2, { teams: [ALPHA, BETA], plannedStatus: "Next project" }),
        row(3, { name: null }, [{ field: "name", message: "Name is required." }]),
        row(4, { name: null, email: null, position: null, attendanceMode: null, resource: null, onboardDate: null, departureDate: null, userId: "BS2001", plannedStatus: "New plan" }, [], { action: "update" }),
        row(5, { userId: null, name: "Test Nobody", email: null, position: null, attendanceMode: null, resource: null, onboardDate: null, departureDate: null }, [], { action: "skip" }),
      ),
      3,
      "name",
      "  Test User Three  ",
    );
    expect(savePayloadOf(d)).toEqual({
      userType: "TRAINEE",
      rows: [
        { rowNumber: 2, userId: "BS1001", decision: "add", name: "Test User One", email: "test.one@example.com", position: "BACKEND", attendanceMode: "ONLINE", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30", teamIds: ["team-alpha", "team-beta"], plannedStatus: "Next project" },
        { rowNumber: 3, userId: "BS1001", decision: "add", name: "Test User Three", email: "test.one@example.com", position: "BACKEND", attendanceMode: "ONLINE", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30" },
        { rowNumber: 4, userId: "BS2001", plannedStatus: "New plan" },
        { rowNumber: 5, userId: "", name: "Test Nobody" },
      ],
    });
  });

  it("a new user set to Skip is sent as a skip, with nothing else to check", () => {
    const d = setDecision(draft(row(2), row(3, { name: null }, [{ field: "name", message: "Name is required." }])), 3, "skip");
    expect(savePayloadOf(d).rows).toEqual([expect.objectContaining({ rowNumber: 2, decision: "add" }), { rowNumber: 3, userId: "BS1001", decision: "skip" }]);
  });

  it("always names the user type of the file", () => {
    for (const choice of USER_TYPE_CHOICES) expect(savePayloadOf(draftFor(choice.value, [row(2)])).userType).toBe(choice.value);
  });

  it("an existing user with only an ID and one value sends only those, so the API keeps everything else", () => {
    const [only] = savePayloadOf(draft(row(2, { userId: "BS2001", name: null, email: null, position: null, attendanceMode: null, resource: null, onboardDate: null, departureDate: null, notes: "A note" }, [], { action: "update" }))).rows;
    expect(Object.keys(only!).sort()).toEqual(["notes", "rowNumber", "userId"]);
  });

  it("leaves out a value the API could not read, so it is not warned about twice", () => {
    const [sent] = savePayloadOf(draft(row(2, { position: "Data Scientist", attendanceMode: "Remote", resource: "Contractor", onboardDate: "soon", departureDate: "next year" }))).rows;
    expect(sent).toEqual({ rowNumber: 2, userId: "BS1001", decision: "add", name: "Test User One", email: "test.one@example.com" });
  });

  it("sends the name of a position only with the position Other, and the position Other only with a name", () => {
    const other = savePayloadOf(draft(row(2, { position: "OTHER", customPosition: " Data Scientist " }))).rows[0];
    expect(other).toMatchObject({ position: "OTHER", customPosition: "Data Scientist" });
    const noName = savePayloadOf(draft(row(2, { position: "OTHER", customPosition: null }))).rows[0]!;
    expect(noName).not.toHaveProperty("position");
    expect(noName).not.toHaveProperty("customPosition");
    const back = editCell(draft(row(2, { position: "OTHER", customPosition: "Data Scientist" })), 2, "position", "BACKEND");
    expect(savePayloadOf(back).rows[0]).not.toHaveProperty("customPosition");
  });

  it("a filled default cell is sent, an empty one is left to the API's default", () => {
    const d = draft(row(2, { position: null, attendanceMode: null, onboardDate: null }, [], { autoFilled: ["position", "attendanceMode", "onboardDate"] }));
    const empty = savePayloadOf(d).rows[0]!;
    for (const key of ["position", "attendanceMode", "onboardDate"]) expect(empty).not.toHaveProperty(key);
    const filled = savePayloadOf(editCell(editCell(d, 2, "attendanceMode", "ONLINE"), 2, "onboardDate", "2026-12-15")).rows[0]!;
    expect(filled).toMatchObject({ attendanceMode: "ONLINE", onboardDate: "2026-12-15" });
  });

  it("the archive carries the chosen IDs, the reason and the note without its spaces; nobody chosen, no archive", () => {
    const d = setArchiveNote(setArchiveReason(setMissingChoice(setMissingChoice(draftFor("CENTRAL_RND", [row(2)], [missingUser("BS3001"), missingUser("BS3002"), missingUser("BS3003")]), "BS3001", "archive"), "BS3003", "archive"), "MOVED_TO_OTHER_SIDE"), "  Moved to the other side in December.  ");
    expect(savePayloadOf(d).archive).toEqual({ userIds: ["BS3001", "BS3003"], reason: "MOVED_TO_OTHER_SIDE", note: "Moved to the other side in December." });
    expect(savePayloadOf(draftFor("CENTRAL_RND", [row(2)], [missingUser("BS3001")])).archive).toBeUndefined();
  });

  it("holds no password of any kind", () => {
    expect(JSON.stringify(savePayloadOf(sample()))).not.toMatch(/password|temporary/i);
  });
});

describe("a 400 of the save", () => {
  it("puts the API's problems back on their rows: red again, and a row it does not name is clear", () => {
    let d = sample();
    d = editCell(editCell(d, 3, "name", "Test User Two"), 3, "departureDate", "2027-06-30");
    expect(isRed(find(d, 3), "name")).toBe(false);
    const back = applyRejection(d, [
      { rowNumber: 3, errors: [{ field: "email", message: "Email is already used by another account." }] },
      { rowNumber: 99, errors: [{ field: "name", message: "A row that is not in the file." }] },
    ]);
    expect(find(back, 3).errors).toEqual({ email: "Email is already used by another account." });
    expect(isRed(find(back, 3), "email")).toBe(true);
    expect(isRed(find(back, 3), "name")).toBe(false);
    expect(find(back, 4).errors).toEqual({});
    // what the PM typed is kept
    expect(find(back, 3).values.name).toBe("Test User Two");
  });

  it("a row set to Skip was not checked, so it keeps its marks", () => {
    const skipped = setDecision(sample(), 3, "skip");
    const back = applyRejection(skipped, [{ rowNumber: 4, errors: [{ field: "email", message: "Email is already used by another account." }] }]);
    expect(find(back, 3)).toBe(find(skipped, 3));
    expect(Object.keys(find(back, 3).errors).sort()).toEqual(["departureDate", "name"]);
    expect(find(back, 4).errors).toEqual({ email: "Email is already used by another account." });
  });

  it("marks a cell empty at the answer, so filling it clears the mark again", () => {
    const d = draft(row(2, { departureDate: null }));
    const back = applyRejection(d, [{ rowNumber: 2, errors: [{ field: "departureDate", message: "Departure date is required." }] }]);
    expect(isRed(find(back, 2), "departureDate")).toBe(true);
    expect(isRed(find(editCell(back, 2, "departureDate", "2027-06-30"), 2), "departureDate")).toBe(false);
  });
});

describe("an existing user", () => {
  it("shows current → new for what changes, 'keep current' for what is empty, and nothing for what is the same", () => {
    const current = values({ userId: "BS2001", name: "Test Existing", plannedStatus: "Old plan", expertise: "Node.js", teams: [ALPHA], position: "FULLSTACK" });
    const update = row(2, { userId: "BS2001", name: null, email: null, position: "BACKEND", attendanceMode: null, resource: null, onboardDate: null, departureDate: null, plannedStatus: "New plan", expertise: "Node.js", teams: [ALPHA, BETA] }, [], { action: "update", current });
    const plan = planOf(find(draft(update), 2));
    expect(plan.changes).toEqual([
      { field: "position", label: "Position", from: "Full Stack", to: "Backend" },
      { field: "teams", label: "Teams", from: "Team Alpha", to: "adds Team Beta" },
      { field: "plannedStatus", label: "Planned Status", from: "Old plan", to: "New plan" },
    ]);
    expect(plan.keeps).toEqual(["name", "email", "attendanceMode", "resource", "onboardDate", "departureDate", "billType", "nonBilledSince", "sbu", "experience", "notes"]);
  });

  it("shows a day as DD/MM/YYYY, the name of an Other position and 'Not set' for a value that was empty", () => {
    const current = values({ userId: "BS2001", position: "OTHER", customPosition: "Data Scientist", sbu: null, departureDate: "2027-06-30" });
    const update = row(2, { userId: "BS2001", name: null, email: null, position: "OTHER", customPosition: "ML Engineer", attendanceMode: null, resource: null, onboardDate: null, departureDate: "2027-07-31", sbu: "SBU 1" }, [], { action: "update", current });
    expect(planOf(find(draft(update), 2)).changes).toEqual([
      { field: "position", label: "Position", from: "Data Scientist", to: "ML Engineer" },
      { field: "departureDate", label: "Departure Date", from: "30/06/2027", to: "31/07/2027" },
      { field: "sbu", label: "SBU", from: "Not set", to: "SBU 1" },
    ]);
  });

  it("a field with a warning is not a change: the API does not apply it, and the warning says why", () => {
    const current = values({ userId: "BS2001", email: "test.existing@example.com" });
    const update = row(2, { userId: "BS2001", name: null, email: "test.taken@example.com", position: null, attendanceMode: null, resource: null, onboardDate: null, departureDate: null }, [], {
      action: "update",
      current,
      warnings: [{ field: "email", message: "Email not changed: used by another account" }],
    });
    const r = find(draft(update), 2);
    const plan = planOf(r);
    expect(plan.changes.some((c) => c.field === "email")).toBe(false);
    expect(plan.keeps).not.toContain("email");
    expect(warningList(r)).toEqual([{ key: "email", label: "Email", message: "Email not changed: used by another account" }]);
  });
});

describe("the steps", () => {
  it("only a save in progress makes the dialog persistent", () => {
    const check = (saving: boolean): Stage => ({ step: "check", draft: draft(row(2)), saving, notice: "" });
    expect(isSaving(check(true))).toBe(true);
    expect(isSaving(check(false))).toBe(false);
    expect(isSaving({ step: "choose", error: "" })).toBe(false);
    expect(isSaving({ step: "previewing", fileName: "users.xlsx" })).toBe(false);
    expect(isSaving({ step: "result", created: 1, updated: 0, skipped: 0, archived: 0, emailNotSent: [] })).toBe(false);
  });

  it("the waiting text and the result text, with all four counts", () => {
    expect(savingText(300)).toBe("Saving 300 rows. A large file can take up to a minute; keep this page open.");
    expect(savingText(1)).toBe("Saving 1 row. A large file can take up to a minute; keep this page open.");
    expect(resultText({ created: 3, updated: 1, skipped: 2, archived: 4 })).toBe("Added 3, updated 1, skipped 2, archived 4.");
    expect(resultText({ created: 0, updated: 0, skipped: 0, archived: 0 })).toBe("Added 0, updated 0, skipped 0, archived 0.");
  });

  it("closing after a result reloads the list and the filter values and shows the result; closing after a failed save reloads quietly", () => {
    expect(closeEffect({ step: "result", created: 2, updated: 1, skipped: 0, archived: 3, emailNotSent: [] })).toEqual({ reload: true, toast: "Added 2, updated 1, skipped 0, archived 3." });
    expect(closeEffect({ step: "failed", message: "Row 3: ..." })).toEqual({ reload: true, toast: "" });
    expect(closeEffect({ step: "choose", error: "" })).toEqual({ reload: false, toast: "" });
    expect(closeEffect({ step: "check", draft: draft(row(2)), saving: false, notice: "" })).toEqual({ reload: false, toast: "" });
  });
});

describe("an answer without the fields ADR-0018 added", () => {
  // The answer the screen of PR #76 read: create and update rows only, no warnings, no defaults, no list of missing users.
  const oldRow: UserImportRowResult = { rowNumber: 2, action: "create", values: values(), errors: [{ field: "name", message: "Name is required." }] };
  const oldAnswer: UserImportPreviewResponse = { columns: NO_COLUMNS, rows: [oldRow, { ...oldRow, rowNumber: 3, action: "update", errors: [], current: values() }], summary: { total: 2, create: 1, update: 1, withErrors: 1 } };

  it("is still a valid answer of the monthly preview, and gives a draft with no warning, no default and nobody missing", () => {
    const monthly: UserImportMonthlyPreviewResponse = oldAnswer; // the rows only widen: "skip" is one more action
    const d = draftOf(monthly, "TRAINEE", UPLOADED);
    expect(d.rows.map((r) => r.action)).toEqual(["create", "update"]);
    expect(d.rows.every((r) => r.autoFilled.length === 0 && Object.keys(r.warnings).length === 0)).toBe(true);
    expect(d.missing).toEqual([]);
    expect(isRed(find(d, 2), "name")).toBe(true);
    expect(isDefaulted(find(d, 2), "position")).toBe(false);
  });
});
