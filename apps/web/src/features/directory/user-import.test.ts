import { describe, expect, it } from "vitest";
import type { UserImportColumns, UserImportError, UserImportPreviewResponse, UserImportRowResult, UserImportValues } from "@bs23/contracts";
import {
  applyRejection,
  canSave,
  closeEffect,
  draftOf,
  editCell,
  editTeams,
  fileProblem,
  fillableColumns,
  fillEmpty,
  FILE_TOO_BIG,
  FILE_WRONG_TYPE,
  isRed,
  isSaving,
  planOf,
  problemColumns,
  problemCounts,
  problemRows,
  problemsText,
  resultText,
  saveRowsOf,
  savingText,
  summaryOf,
  type ImportDraft,
  type Stage,
} from "./user-import";

// Every name, email and ID here is made up.
const ALPHA = { id: "team-alpha", name: "Team Alpha" };
const BETA = { id: "team-beta", name: "Team Beta" };
const NO_COLUMNS: UserImportColumns = { matched: [], unknown: [], ignored: [] };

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
function row(rowNumber: number, over: Partial<UserImportValues> = {}, errors: UserImportError[] = [], extra: Partial<UserImportRowResult> = {}): UserImportRowResult {
  return { rowNumber, action: "create", values: values(over), errors, ...extra };
}
const preview = (rows: UserImportRowResult[], columns = NO_COLUMNS): UserImportPreviewResponse => ({ columns, rows, summary: { total: rows.length, create: 0, update: 0, withErrors: 0 } });
const draft = (...rows: UserImportRowResult[]): ImportDraft => draftOf(preview(rows));
const find = (d: ImportDraft, rowNumber: number) => d.rows.find((r) => r.rowNumber === rowNumber)!;

/** Three rows: a good one, one with a missing name and a missing departure date, one with a position it could not read and a bad email. */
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
    ]),
  );
}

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

describe("the draft of the rows", () => {
  it("counts the rows as they are", () => {
    const d = draft(row(2), row(3, {}, [{ field: "email", message: "Enter a valid email address." }]), row(4, {}, [], { action: "update", current: values() }));
    expect(summaryOf(d)).toEqual({ total: 3, create: 2, update: 1, withErrors: 1 });
  });

  it("shows only the rows with problems and only the columns that have a problem", () => {
    const d = sample();
    expect(problemRows(d).map((r) => r.rowNumber)).toEqual([3, 4]);
    expect(problemColumns(d)).toEqual(["name", "email", "position", "departureDate"]);
    expect(problemColumns(draft(row(2), row(3)))).toEqual([]);
  });

  it("a problem in the name of an Other position belongs to the Position column", () => {
    const d = draft(row(2, { position: "OTHER" }, [{ field: "customPosition", message: "Enter a position name of up to 100 characters." }]));
    expect(problemColumns(d)).toEqual(["position"]);
  });

  it("keeps the text of a cell the API could not read, next to the value in the box", () => {
    const r = find(sample(), 4);
    expect(r.asRead.position).toBe("Data Scientist");
    expect(r.values.position).toBe("Data Scientist");
  });
});

describe("a red cell", () => {
  it("is red while the API's problem stands, and empty cells show as empty", () => {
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
    const d = editTeams(draft(row(2, {}, [{ field: "teams", message: 'Team "Team Nowhere" was not found.' }])), 2, [ALPHA, BETA]);
    expect(find(d, 2).values.teams).toEqual([ALPHA, BETA]);
  });
});

describe("Save", () => {
  it("is blocked while a red cell that must be filled is still empty, and counts the problems left", () => {
    const d = sample();
    expect(canSave(d)).toBe(false);
    expect(problemCounts(d)).toEqual({ left: 5, mustFill: 3 });
    expect(problemsText(problemCounts(d))).toBe("5 problems left. 3 of them must be filled in before you can save.");
  });

  it("is open once every empty red cell is filled; the cells that were fixed are checked again by the API", () => {
    let d = sample();
    d = editCell(editCell(d, 3, "name", "Test User Two"), 3, "departureDate", "2027-06-30");
    d = editCell(d, 4, "departureDate", "2027-06-30");
    expect(problemCounts(d)).toEqual({ left: 2, mustFill: 0 });
    expect(canSave(d)).toBe(true);
    expect(problemsText(problemCounts(d))).toBe("2 problems left. The cells you changed are checked again when you save.");
  });

  it("says so when nothing is marked", () => {
    expect(canSave(draft(row(2)))).toBe(true);
    expect(problemsText(problemCounts(draft(row(2))))).toBe("No problems are marked.");
    expect(problemsText({ left: 1, mustFill: 0 })).toBe("1 problem left. The cells you changed are checked again when you save.");
  });

  it("cannot save a file with no rows", () => {
    expect(canSave(draft())).toBe(false);
  });

  it("waits for the name of an Other position, even when the API had no problem with the position", () => {
    let d = draft(row(2, {}, [{ field: "email", message: "Enter a valid email address." }]));
    d = editCell(d, 2, "email", "test.two@example.com");
    d = editCell(d, 2, "position", "OTHER");
    expect(canSave(d)).toBe(false);
    expect(problemCounts(d)).toEqual({ left: 2, mustFill: 1 });
    d = editCell(d, 2, "customPosition", "Data Scientist");
    expect(canSave(d)).toBe(true);
  });
});

describe("Fill all empty", () => {
  it("offers the columns that have empty red cells, with how many, and not the ID, the email or the teams", () => {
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
  });

  it("fills only the EMPTY red cells of that column and never overwrites a value", () => {
    const d = sample();
    const next = fillEmpty(d, "departureDate", "2027-06-30");
    expect(find(next, 3).values.departureDate).toBe("2027-06-30");
    expect(find(next, 4).values.departureDate).toBe("2027-06-30");
    expect(find(next, 2).values.departureDate).toBe("2027-06-30"); // row 2 already had this exact date; it is untouched
    // a row that had a value in a red cell keeps it
    const withValue = draft(
      row(2, { departureDate: null }, [{ field: "departureDate", message: "Departure date is required." }]),
      row(3, { departureDate: "2026-01-01" }, [{ field: "departureDate", message: "Departure date must be after the onboarding date." }]),
    );
    const filled = fillEmpty(withValue, "departureDate", "2027-06-30");
    expect(find(filled, 2).values.departureDate).toBe("2027-06-30");
    expect(find(filled, 3).values.departureDate).toBe("2026-01-01");
  });

  it("does not touch an empty cell that is not red, and only the chosen column changes", () => {
    const d = draft(
      row(2, { departureDate: null, expertise: null }, [{ field: "departureDate", message: "Departure date is required." }]),
      row(3, { departureDate: null, name: "Test User Three" }, [{ field: "name", message: "Name is too long." }]),
    );
    const next = fillEmpty(d, "departureDate", "2027-06-30");
    expect(find(next, 2).values.departureDate).toBe("2027-06-30");
    expect(find(next, 2).values.expertise).toBe("");
    expect(find(next, 3).values.departureDate).toBe(""); // empty, but not red
    expect(find(next, 3).values.name).toBe("Test User Three");
  });

  it("clears the required mark of the cells it filled, and nothing else", () => {
    const next = fillEmpty(sample(), "departureDate", "2027-06-30");
    expect(isRed(find(next, 3), "departureDate")).toBe(false);
    expect(isRed(find(next, 3), "name")).toBe(true);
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

describe("the rows Save sends", () => {
  it("sends every row, not only the fixed ones, with the teams as IDs and no empty value", () => {
    const d = editCell(
      draft(
        row(2, { teams: [ALPHA, BETA], plannedStatus: "Next project" }),
        row(3, { name: null }, [{ field: "name", message: "Name is required." }]),
        row(4, { name: null, email: null, position: null, attendanceMode: null, resource: null, onboardDate: null, departureDate: null, userId: "BS2001", plannedStatus: "New plan" }, [], { action: "update" }),
      ),
      3,
      "name",
      "  Test User Three  ",
    );
    expect(saveRowsOf(d)).toEqual([
      { rowNumber: 2, userId: "BS1001", name: "Test User One", email: "test.one@example.com", position: "BACKEND", attendanceMode: "ONLINE", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30", teamIds: ["team-alpha", "team-beta"], plannedStatus: "Next project" },
      { rowNumber: 3, userId: "BS1001", name: "Test User Three", email: "test.one@example.com", position: "BACKEND", attendanceMode: "ONLINE", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30" },
      { rowNumber: 4, userId: "BS2001", plannedStatus: "New plan" },
    ]);
  });

  it("an update row with only an ID and one value sends only those, so the API keeps everything else", () => {
    const [only] = saveRowsOf(draft(row(2, { userId: "BS2001", name: null, email: null, position: null, attendanceMode: null, resource: null, onboardDate: null, departureDate: null, notes: "A note" }, [], { action: "update" })));
    expect(Object.keys(only!).sort()).toEqual(["notes", "rowNumber", "userId"]);
  });

  it("sends the name of a position only with the position Other", () => {
    const other = saveRowsOf(draft(row(2, { position: "OTHER", customPosition: " Data Scientist " })));
    expect(other[0]).toMatchObject({ position: "OTHER", customPosition: "Data Scientist" });
    const back = editCell(draft(row(2, { position: "OTHER", customPosition: "Data Scientist" })), 2, "position", "BACKEND");
    expect(saveRowsOf(back)[0]).not.toHaveProperty("customPosition");
  });

  it("holds no password of any kind", () => {
    const rows = JSON.stringify(saveRowsOf(sample()));
    expect(rows).not.toMatch(/password|temporary/i);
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
    expect(problemRows(back).map((r) => r.rowNumber)).toEqual([3]);
    expect(problemColumns(back)).toEqual(["email"]);
    expect(find(back, 4).errors).toEqual({});
    // what the PM typed is kept
    expect(find(back, 3).values.name).toBe("Test User Two");
  });

  it("marks a cell empty at the answer, so filling it clears the mark again", () => {
    const d = draft(row(2, { departureDate: null }));
    const back = applyRejection(d, [{ rowNumber: 2, errors: [{ field: "departureDate", message: "Departure date is required." }] }]);
    expect(isRed(find(back, 2), "departureDate")).toBe(true);
    expect(isRed(find(editCell(back, 2, "departureDate", "2027-06-30"), 2), "departureDate")).toBe(false);
  });
});

describe("the list of all rows", () => {
  it("a new user lists what the row fills in", () => {
    const plan = planOf(find(draft(row(2, { teams: [ALPHA], plannedStatus: "Next project" })), 2));
    expect(plan.changes).toEqual([]);
    expect(plan.filled.map((f) => `${f.label}: ${f.value}`)).toEqual([
      "Employee Name: Test User One",
      "Email: test.one@example.com",
      "Position: Backend",
      "Attendance Mode: Online",
      "User Type: Trainee",
      "Onboarding Date: 2026-12-01",
      "Departure Date: 2027-06-30",
      "Teams: Team Alpha",
      "Planned Status: Next project",
    ]);
  });

  it("an update shows current → new for what changes, 'keeps current' for what is empty, and nothing for what is the same", () => {
    const current = values({ userId: "BS2001", name: "Test Existing", plannedStatus: "Old plan", expertise: "Node.js", teams: [ALPHA], position: "FULLSTACK" });
    const update = row(2, { userId: "BS2001", name: null, email: null, position: "BACKEND", attendanceMode: null, resource: null, onboardDate: null, departureDate: null, plannedStatus: "New plan", expertise: "Node.js", teams: [ALPHA, BETA] }, [], { action: "update", current });
    const plan = planOf(find(draft(update), 2));
    expect(plan.changes).toEqual([
      { field: "position", label: "Position", from: "Full Stack", to: "Backend" },
      { field: "teams", label: "Teams", from: "Team Alpha", to: "adds Team Beta" },
      { field: "plannedStatus", label: "Planned Status", from: "Old plan", to: "New plan" },
    ]);
    expect(plan.keeps).toEqual(["name", "email", "attendanceMode", "resource", "onboardDate", "departureDate", "billType", "nonBilledSince", "sbu", "experience", "notes"]);
    expect(plan.changes.some((c) => c.field === "expertise")).toBe(false);
  });

  it("shows the name of an Other position and 'Not set' for a value that was empty", () => {
    const current = values({ userId: "BS2001", position: "OTHER", customPosition: "Data Scientist", sbu: null });
    const update = row(2, { userId: "BS2001", name: null, email: null, position: "OTHER", customPosition: "ML Engineer", attendanceMode: null, resource: null, onboardDate: null, departureDate: null, sbu: "SBU 1" }, [], { action: "update", current });
    expect(planOf(find(draft(update), 2)).changes).toEqual([
      { field: "position", label: "Position", from: "Data Scientist", to: "ML Engineer" },
      { field: "sbu", label: "SBU", from: "Not set", to: "SBU 1" },
    ]);
  });
});

describe("the steps", () => {
  it("only a save in progress makes the dialog persistent", () => {
    const check = (saving: boolean): Stage => ({ step: "check", draft: draft(row(2)), saving, notice: "" });
    expect(isSaving(check(true))).toBe(true);
    expect(isSaving(check(false))).toBe(false);
    expect(isSaving({ step: "choose", error: "" })).toBe(false);
    expect(isSaving({ step: "previewing", fileName: "users.xlsx" })).toBe(false);
    expect(isSaving({ step: "result", created: 1, updated: 0, emailNotSent: [] })).toBe(false);
  });

  it("the waiting text and the result text", () => {
    expect(savingText(300)).toBe("Saving 300 rows. A large file can take up to a minute; keep this page open.");
    expect(savingText(1)).toBe("Saving 1 row. A large file can take up to a minute; keep this page open.");
    expect(resultText({ created: 3, updated: 1 })).toBe("Added 3 users, updated 1 user.");
    expect(resultText({ created: 1, updated: 0 })).toBe("Added 1 user, updated 0 users.");
  });

  it("closing after a result reloads the list and the filter values and shows the result; closing after a failed save reloads quietly", () => {
    expect(closeEffect({ step: "result", created: 2, updated: 1, emailNotSent: [] })).toEqual({ reload: true, toast: "Added 2 users, updated 1 user." });
    expect(closeEffect({ step: "failed", message: "Row 3: ..." })).toEqual({ reload: true, toast: "" });
    expect(closeEffect({ step: "choose", error: "" })).toEqual({ reload: false, toast: "" });
    expect(closeEffect({ step: "check", draft: draft(row(2)), saving: false, notice: "" })).toEqual({ reload: false, toast: "" });
  });
});
