import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { UserImportColumns, UserImportError, UserImportPreviewResponse, UserImportRowResult, UserImportValues } from "@bs23/contracts";

// Dialogs draw into document.body through a portal. These tests render them in place, with no browser, by giving the portal a
// stand-in `document` and rendering the children where they are.
vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), createPortal: (children: unknown) => children }));
vi.stubGlobal("document", { body: {} });

import { EXPECTED_HEADINGS, UploadUsersView, type UploadViewProps } from "./components/upload-users-dialog";
import { ROWS_PER_PAGE } from "./components/upload-users-table";
import { draftOf, editCell, fillEmpty, startStage, type Stage } from "./user-import";

// Every name, email and ID here is made up.
const noop = () => undefined;
const TEAMS = { status: "ready" as const, list: [{ id: "team-alpha", name: "Team Alpha" }, { id: "team-beta", name: "Team Beta" }] };

function values(over: Partial<UserImportValues> = {}): UserImportValues {
  return {
    userId: "BS1001", name: "Test User One", email: "test.one@example.com", position: "BACKEND", customPosition: null, attendanceMode: "ONLINE", resource: "TRAINEE",
    onboardDate: "2026-12-01", departureDate: "2027-06-30", teams: [], expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, experience: null, notes: null,
    ...over,
  };
}
const row = (rowNumber: number, over: Partial<UserImportValues> = {}, errors: UserImportError[] = [], extra: Partial<UserImportRowResult> = {}): UserImportRowResult => ({ rowNumber, action: "create", values: values(over), errors, ...extra });

const COLUMNS: UserImportColumns = { matched: [], unknown: ["Favourite colour"], ignored: ["Duration (Days)"] };
function previewOf(): UserImportPreviewResponse {
  const rows = [
    row(2, { teams: [{ id: "team-alpha", name: "Team Alpha" }], plannedStatus: "Next project" }),
    row(3, { userId: "BS1002", name: null, departureDate: null }, [
      { field: "name", message: "Name is required." },
      { field: "departureDate", message: "Departure date is required." },
    ]),
    row(4, { userId: "BS1003", position: "Data Scientist", departureDate: null }, [
      { field: "position", message: "Choose Frontend, Backend, Full Stack or QA." },
      { field: "departureDate", message: "Departure date is required." },
    ]),
    row(5, { userId: "BS2001", name: null, email: null, position: null, attendanceMode: null, resource: null, onboardDate: null, departureDate: null, plannedStatus: "New plan" }, [], {
      action: "update",
      current: values({ userId: "BS2001", name: "Test Existing", plannedStatus: "Old plan" }),
    }),
  ];
  return { columns: COLUMNS, rows, summary: { total: 4, create: 3, update: 1, withErrors: 2 } };
}

function view(stage: Stage, over: Partial<UploadViewProps> = {}) {
  return renderToStaticMarkup(
    <UploadUsersView
      stage={stage}
      teams={TEAMS}
      inputKey={0}
      problemShown={ROWS_PER_PAGE}
      allOpen={false}
      allShown={ROWS_PER_PAGE}
      onFile={noop}
      onSave={noop}
      onClose={noop}
      onChooseAgain={noop}
      onToggleAll={noop}
      onMoreProblems={noop}
      onMoreAll={noop}
      onCell={noop}
      onTeams={noop}
      onFill={noop}
      {...over}
    />,
  );
}
const check = (draft = draftOf(previewOf()), over: Partial<Extract<Stage, { step: "check" }>> = {}): Stage => ({ step: "check", draft, saving: false, notice: "", ...over });
/** The attribute, not the Tailwind class `disabled:...` that every button carries. */
const isDisabled = (markup: string) => / disabled=""/.test(markup);
const button = (html: string, text: string) => new RegExp(`<button[^>]*>(?:<svg[^>]*>.*?</svg>)?${text}</button>`).exec(html)?.[0] ?? "";

describe("step 1: choose a file", () => {
  it("takes an .xlsx or .csv, says what the headings are and how big the file may be, and names the box", () => {
    const html = view(startStage());
    expect(html).toContain("Upload users");
    expect(html).toContain('type="file"');
    expect(html).toContain('accept=".xlsx,.csv"');
    expect(html).toContain('<label for="up-file"');
    expect(html).toContain("up to 5 MB");
    for (const heading of ["Employee ID", "Employee Name", "Email", "Position", "Attendance Mode", "User Type", "Onboarding Date", "Departure Date", "Teams", "Expertise", "Bill Type", "Non-Billed Date", "SBU", "Planned Status", "Yrs of Experience", "Note"]) {
      expect(EXPECTED_HEADINGS).toContain(heading);
    }
    expect(EXPECTED_HEADINGS).toContain("Duration (Days) is calculated by the system, so it is ignored.");
  });

  it("is a normal dialog: it has the corner X and the Cancel button", () => {
    const html = view(startStage());
    expect(html).toContain('aria-label="Close dialog"');
    expect(isDisabled(button(html, "Cancel"))).toBe(false);
    expect(html).not.toContain("sm:max-w-[min(96vw,90rem)]");
  });

  it("shows the message of a refused file", () => {
    expect(view({ step: "choose", error: "The file is larger than 5 MB." })).toContain("The file is larger than 5 MB.");
  });

  it("shows a waiting state while the file is read, and the box cannot take another file", () => {
    const html = view({ step: "previewing", fileName: "users.xlsx" });
    expect(html).toContain('role="status"');
    expect(html).toContain("Reading and checking users.xlsx");
    expect(/<input[^>]*type="file"[^>]*disabled=""/.test(html) || /<input[^>]*disabled=""[^>]*type="file"/.test(html)).toBe(true);
  });
});

describe("step 2: check the rows", () => {
  const html = view(check());

  it("is a wide dialog and has the summary and the columns that are not used", () => {
    expect(html).toContain("sm:max-w-[min(96vw,90rem)]");
    expect(html).toContain("4 rows");
    expect(html).toMatch(/3 new users, 1 update, 2 rows with problems\./);
    expect(html).toContain("Columns the system does not know, so they are ignored: Favourite colour.");
    expect(html).toContain("Columns the system calculates itself, so they are ignored: Duration (Days).");
  });

  it("leaves the columns note out when every column was understood", () => {
    const clean = draftOf({ ...previewOf(), columns: { matched: [], unknown: [], ignored: [] } });
    expect(view(check(clean))).not.toContain("so they are ignored");
  });

  it("the table has only the rows with problems and only the columns that have a problem", () => {
    const table = html.slice(html.indexOf("Rows with problems ("), html.indexOf("All rows ("));
    expect(table).toContain("Row 3");
    expect(table).toContain("Row 4");
    expect(table).not.toContain("Row 2");
    expect(table).not.toContain("Row 5");
    for (const heading of ["Row", "Employee ID", "Employee Name", "Position", "Departure Date"]) expect(table).toContain(`>${heading}<`);
    for (const heading of ["Email", "Attendance Mode", "User Type", "Onboarding Date", "Teams", "Expertise", "Planned Status"]) expect(table).not.toContain(`>${heading}<`);
  });

  it("a red cell shows the problem as text, is marked invalid and is linked to its message", () => {
    expect(html).toContain("Name is required.");
    expect(html).toContain("Choose Frontend, Backend, Full Stack or QA.");
    expect(html).toContain('aria-label="Employee Name, row 3"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="up-3-name-error"');
    expect(html).toContain('id="up-3-name-error"');
    expect(html).toContain("bg-red-50");
    expect(html).toContain("Problem: ");
  });

  it("every box has a name: the column and the row", () => {
    for (const label of ["Employee Name, row 3", "Departure Date, row 3", "Position, row 4", "Departure Date, row 4"]) expect(html).toContain(`aria-label="${label}"`);
  });

  it("a cell the API could not read shows the text of the file next to its box", () => {
    expect(html).toContain("In the file: ");
    expect(html).toContain("Data Scientist");
  });

  it("the position is a dropdown with the four positions and Other, and the dates are date boxes", () => {
    for (const label of ["Frontend", "Backend", "Full Stack", "QA", "Other"]) expect(html).toContain(`>${label}</option>`);
    expect(html).toContain('type="date"');
  });

  it("offers 'Fill all empty' for a column with empty red cells, with how many, and not for a column without", () => {
    expect(html).toContain('aria-label="Fill all empty Departure Date cells (2)"');
    expect(html).toContain('aria-label="Fill all empty Employee Name cells (1)"');
    expect(html).not.toContain("Fill all empty Position cells"); // its red cell has a value (Data Scientist)
    expect(html).not.toContain("Fill all empty Employee ID");
  });

  it("the list of all rows is collapsed until it is opened", () => {
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("All rows (4)");
    expect(html).not.toContain(">New<");
    const open = view(check(), { allOpen: true });
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain(">New<");
    expect(open).toContain(">Update<");
  });

  it("an update in the list shows what changes and what it keeps", () => {
    const open = view(check(), { allOpen: true });
    expect(open).toContain("Planned Status:");
    expect(open).toContain("Old plan");
    expect(open).toContain("New plan");
    expect(open).toContain("→");
    expect(open).toContain("Keeps current: Employee Name, Email, Position");
  });

  it("Save is disabled and says how many problems are left while a red cell that must be filled is empty", () => {
    expect(isDisabled(button(html, "Save 4 rows"))).toBe(true);
    expect(html).toContain("4 problems left. 3 of them must be filled in before you can save.");
  });

  it("editing and filling the red cells opens Save", () => {
    let draft = draftOf(previewOf());
    draft = editCell(draft, 3, "name", "Test User Two");
    draft = fillEmpty(draft, "departureDate", "2027-06-30");
    const ready = view(check(draft));
    expect(isDisabled(button(ready, "Save 4 rows"))).toBe(false);
    expect(ready).toContain("1 problem left. The cells you changed are checked again when you save.");
    // the cell that was filled is no longer red; the one with a value that the API could not read still is
    expect(ready).not.toContain("Name is required.");
    expect(ready).toContain("Choose Frontend, Backend, Full Stack or QA.");
  });

  it("the teams column is a list of the workspace's teams to choose from, or says they are loading", () => {
    const draft = draftOf({ ...previewOf(), rows: [row(2, { teams: [] }, [{ field: "teams", message: 'Team "Team Nowhere" was not found.' }])] });
    const ready = view(check(draft));
    expect(ready).toContain("Team Alpha");
    expect(ready).toContain("Team Beta");
    expect(ready).toContain('type="checkbox"');
    expect(ready).toContain('Team &quot;Team Nowhere&quot; was not found.');
    expect(view(check(draft), { teams: { status: "loading" } })).toContain("Loading teams…");
    expect(view(check(draft), { teams: { status: "error", error: "Could not load the teams." } })).toContain("Could not load the teams.");
  });

  it("Other asks for the name of the position", () => {
    const draft = draftOf({ ...previewOf(), rows: [row(2, { position: "OTHER", customPosition: null }, [{ field: "position", message: "Position is required." }])] });
    const html2 = view(check(editCell(draft, 2, "position", "OTHER")));
    expect(html2).toContain('aria-label="Position name, row 2"');
    expect(isDisabled(button(html2, "Save 1 row"))).toBe(true);
  });

  it("a notice after a 400 is shown at the top", () => {
    expect(view(check(undefined, { notice: "Some rows still have problems. Nothing was saved." }))).toContain("Some rows still have problems. Nothing was saved.");
  });

  it("a file with problems in no row shows the list and an open Save", () => {
    const clean = draftOf({ ...previewOf(), rows: [row(2)] });
    const clear = view(check(clean));
    expect(clear).toContain("No row has a problem.");
    expect(isDisabled(button(clear, "Save 1 row"))).toBe(false);
  });

  it("a file with no rows cannot be saved", () => {
    const empty = view(check(draftOf({ ...previewOf(), rows: [] })));
    expect(empty).toContain("The file has no rows under the headings.");
    expect(isDisabled(button(empty, "Save 0 rows"))).toBe(true);
  });

  it("shows only the first rows of a long table, and offers more", () => {
    const rows = Array.from({ length: 120 }, (_, i) => row(i + 2, { userId: `BS${3000 + i}`, name: null }, [{ field: "name", message: "Name is required." }]));
    const long = view(check(draftOf({ ...previewOf(), rows })));
    expect(long).toContain(`Showing ${ROWS_PER_PAGE} of 120 rows with problems.`);
    expect(long).toContain("Show 50 more");
    expect(long.match(/aria-label="Employee Name, row \d+"/g)).toHaveLength(ROWS_PER_PAGE);
  });
});

describe("saving", () => {
  const saving = view(check(undefined, { saving: true }));

  it("says how many rows are saved and that it can take a minute, and the dialog cannot be closed", () => {
    expect(saving).toContain("Saving 4 rows. A large file can take up to a minute; keep this page open.");
    expect(saving).not.toContain('aria-label="Close dialog"');
  });

  it("every button and every box is disabled", () => {
    expect(isDisabled(button(saving, "Cancel"))).toBe(true);
    expect(isDisabled(button(saving, "Choose another file"))).toBe(true);
    expect(saving).toMatch(/<button[^>]*disabled=""[^>]*>(?:<svg[^>]*>.*?<\/svg>)?Saving…<\/button>/);
    expect(saving).toMatch(/<fieldset disabled=""[^>]*>/);
  });

  it("the dialog is persistent only while it saves", () => {
    expect(view(check())).toContain('aria-label="Close dialog"');
    expect(view({ step: "result", created: 1, updated: 0, emailNotSent: [] })).toContain('aria-label="Close dialog"');
  });
});

describe("step 3: the result, and a failure", () => {
  it("says how many users were added and updated, and there is nothing else to do when every email was sent", () => {
    const html = view({ step: "result", created: 3, updated: 1, emailNotSent: [] });
    expect(html).toContain("Added 3 users, updated 1 user.");
    expect(html).not.toContain("did not get their account email");
    expect(button(html, "Close")).not.toBe("");
  });

  it("lists the users whose account email was not sent and says what to do", () => {
    const html = view({ step: "result", created: 2, updated: 0, emailNotSent: [{ userId: "BS1002", name: "Test User Two" }] });
    expect(html).toContain("These users did not get their account email. Use Reset password for each of them.");
    expect(html).toContain("BS1002");
    expect(html).toContain("Test User Two");
    expect(html).toContain(">Employee ID<");
  });

  it("a failed save shows the API's message and a button to choose the file again", () => {
    const html = view({ step: "failed", message: "Row 3: This ID is already used. The data changed while saving, so nothing was saved. Check the file again." });
    expect(html).toContain("Row 3: This ID is already used. The data changed while saving, so nothing was saved. Check the file again.");
    expect(button(html, "Choose the file again")).not.toBe("");
  });
});

describe("no password anywhere", () => {
  it("no step of the dialog shows, asks for or sends a password (the API makes it and only emails it)", () => {
    const stages: Stage[] = [startStage(), { step: "previewing", fileName: "users.xlsx" }, check(), check(undefined, { saving: true }), { step: "failed", message: "x" }, { step: "result", created: 1, updated: 0, emailNotSent: [] }];
    for (const stage of stages) expect(view(stage, { allOpen: true })).not.toMatch(/password|<input[^>]*type="password"/i);
  });
});
