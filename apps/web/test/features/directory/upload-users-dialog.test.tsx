import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { UserImportColumns, UserImportError, UserImportMissingUser, UserImportMonthlyPreviewResponse, UserImportPreviewRow, UserImportValues, UserImportWarning, AutoFilledField } from "@bs23/contracts";

// Dialogs draw into document.body through a portal. These tests render them in place, with no browser, by giving the portal a
// stand-in `document` and rendering the children where they are.
vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), createPortal: (children: unknown) => children }));
vi.stubGlobal("document", { body: {} });

import { EXPECTED_HEADINGS, UploadUsersView, type UploadViewProps } from "@/features/directory/components/upload-users-dialog";
import { ROWS_PER_PAGE } from "@/features/directory/components/upload-users-table";
import { draftOf, editCell, fillEmpty, setAllMissing, setArchiveNote, setDecision, setMissingChoice, startStage, type ImportDraft, type Stage } from "@/features/directory/user-import";

// Every name, email and ID here is made up.
const noop = () => undefined;
const TEAMS = { status: "ready" as const, list: [{ id: "team-alpha", name: "Team Alpha" }, { id: "team-beta", name: "Team Beta" }] };
const UPLOADED = "2026-12-30";
const NO_COLUMNS: UserImportColumns = { matched: [], unknown: ["Favourite colour"], ignored: ["Duration (Days)"] };

function values(over: Partial<UserImportValues> = {}): UserImportValues {
  return {
    userId: "BS1001", name: "Test User One", email: "test.one@example.com", position: "BACKEND", customPosition: null, attendanceMode: "ONLINE", resource: "CENTRAL_RND",
    onboardDate: "2026-12-01", departureDate: null, teams: [], expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, experience: null, notes: null,
    ...over,
  };
}
const row = (rowNumber: number, over: Partial<UserImportValues> = {}, errors: UserImportError[] = [], extra: Partial<UserImportPreviewRow> = {}): UserImportPreviewRow => ({ rowNumber, action: "create", values: values(over), errors, warnings: [], autoFilled: [], ...extra });
const missing = (userId: string, over: Partial<UserImportMissingUser> = {}): UserImportMissingUser => ({ userId, name: `Missing ${userId}`, email: `${userId.toLowerCase()}@example.com`, billType: null, sbu: null, nonBilledSince: null, ...over });
const warn = (field: UserImportWarning["field"], message: string): UserImportWarning => ({ field, message });

const EMPTY_DEFAULTS: AutoFilledField[] = ["position", "attendanceMode", "onboardDate"];

/** Row 2 has empty position, attendance mode and onboarding date; row 3 has no name and an unreadable position; row 4 and 5 exist; row 6 is skipped by the system. */
function previewOf(): UserImportMonthlyPreviewResponse {
  const rows: UserImportPreviewRow[] = [
    row(2, { position: null, attendanceMode: null, onboardDate: null, teams: [{ id: "team-alpha", name: "Team Alpha" }] }, [], { autoFilled: EMPTY_DEFAULTS }),
    row(3, { userId: "BS1002", name: null, position: "Data Scientist" }, [{ field: "name", message: "Name is required." }], {
      warnings: [warn("position", 'Position "Data Scientist" was not understood (choose Frontend, Backend, Full Stack or QA). The default position (Other, Not set) was used.')],
      autoFilled: ["position"],
    }),
    row(4, { userId: "BS2001", name: null, email: "test.taken@example.com", position: null, attendanceMode: null, resource: null, onboardDate: null, plannedStatus: "New plan" }, [], {
      action: "update",
      current: values({ userId: "BS2001", name: "Test Existing", email: "test.existing@example.com", plannedStatus: "Old plan" }),
      warnings: [warn("email", "Email not changed: used by another account")],
    }),
    row(5, { userId: "BS2002", name: null, email: null, position: null, attendanceMode: null, resource: null, onboardDate: null, notes: "Same" }, [], { action: "update", current: values({ userId: "BS2002", name: "Test Existing Two", notes: "Same" }) }),
    row(6, { userId: null, name: "Test Nobody" }, [], { action: "skip", warnings: [warn("userId", "Employee ID is missing. This row is skipped.")] }),
  ];
  return { columns: NO_COLUMNS, rows, summary: { total: 5, create: 2, update: 2, withErrors: 1, skip: 1 }, missing: [missing("BS3001", { billType: "Billed", sbu: "SBU 1", nonBilledSince: "2026-11-01" }), missing("BS3002")] };
}
const sample = (userType: "CENTRAL_RND" | "TRAINEE" = "CENTRAL_RND"): ImportDraft => draftOf(previewOf(), userType, UPLOADED);

const FIRST_PAGES = { created: ROWS_PER_PAGE, existing: ROWS_PER_PAGE, missing: ROWS_PER_PAGE, skipped: ROWS_PER_PAGE };
const CLOSED = { existing: false, skipped: false };

function view(stage: Stage, over: Partial<UploadViewProps> = {}) {
  return renderToStaticMarkup(
    <UploadUsersView
      stage={stage}
      teams={TEAMS}
      inputKey={0}
      userType="CENTRAL_RND"
      shown={FIRST_PAGES}
      open={CLOSED}
      onUserType={noop}
      onFile={noop}
      onSave={noop}
      onClose={noop}
      onChooseAgain={noop}
      onToggle={noop}
      onMore={noop}
      onCell={noop}
      onTeams={noop}
      onFill={noop}
      onDecision={noop}
      onAllDecisions={noop}
      onChoice={noop}
      onAllChoices={noop}
      onReason={noop}
      onNote={noop}
      {...over}
    />,
  );
}
const check = (draft = sample(), over: Partial<Extract<Stage, { step: "check" }>> = {}): Stage => ({ step: "check", draft, saving: false, notice: "", ...over });
const OPEN = { existing: true, skipped: true };
/** The attribute, not the Tailwind class `disabled:...` that every button carries. */
const isDisabled = (markup: string) => / disabled=""/.test(markup);
const button = (html: string, text: string) => new RegExp(`<button[^>]*>(?:<svg[^>]*>.*?</svg>)?${text}</button>`).exec(html)?.[0] ?? "";
const radio = (html: string, name: string, value: string) => new RegExp(`<input[^>]*name="${name}"[^>]*value="${value}"[^>]*>`).exec(html)?.[0] ?? "";
const checked = (tag: string) => /checked=""/.test(tag);
/** The part of the markup between two headings. */
const between = (html: string, from: string, to: string) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from) + 1) === -1 ? undefined : html.indexOf(to, html.indexOf(from) + 1));

describe("step 1: choose the user type and a file", () => {
  const html = view(startStage(), { userType: "" });

  it("asks for the user type before the file, as a required dropdown with Central RND first", () => {
    expect(html).toContain("User type of this file");
    expect(html).toContain('<label for="up-type"');
    expect(html).toMatch(/<select[^>]*id="up-type"[^>]*required=""/);
    const options = [...html.slice(html.indexOf('id="up-type"'), html.indexOf("</select>")).matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]);
    expect(options).toEqual(["Choose the user type…", "Central RND", "Trainee", "Industrial Attachment", "SBU"]);
    expect(html.indexOf('id="up-type"')).toBeLessThan(html.indexOf('id="up-file"'));
  });

  it("says under it that the users of this type who are not in the file will be listed", () => {
    expect(html).toContain("Users of this type who are not in the file will be listed, so you can keep or archive them.");
    expect(html).toContain('aria-describedby="up-type-hint"');
    expect(html).toContain('id="up-type-hint"');
  });

  it("the file box waits for the user type, and opens once it is chosen", () => {
    expect(/<input[^>]*type="file"[^>]*disabled=""/.test(html) || /<input[^>]*disabled=""[^>]*type="file"/.test(html)).toBe(true);
    expect(html).toContain("Choose the user type first.");
    const chosen = view(startStage(), { userType: "TRAINEE" });
    expect(/<input[^>]*type="file"[^>]*disabled=""/.test(chosen) || /<input[^>]*disabled=""[^>]*type="file"/.test(chosen)).toBe(false);
    expect(chosen).toMatch(/<option value="TRAINEE" selected="">Trainee<\/option>/);
    expect(chosen).not.toContain("Choose the user type first.");
  });

  it("takes an .xlsx or .csv, says what the headings are and how big the file may be, and names the box", () => {
    expect(html).toContain("Upload users");
    expect(html).toContain('type="file"');
    expect(html).toContain('accept=".xlsx,.csv"');
    expect(html).toContain('<label for="up-file"');
    expect(html).toContain("up to 5 MB");
    for (const heading of ["Employee ID", "Employee Name", "Email", "Position", "Attendance Mode", "User Type", "Onboarding Date", "Departure Date", "Teams", "Expertise", "Bill Type", "Non-Billed Date", "SBU", "Planned Status", "Yrs of Experience", "Note"]) {
      expect(EXPECTED_HEADINGS).toContain(heading);
    }
    expect(EXPECTED_HEADINGS).toContain("Duration (Days) is calculated by the system, so it is ignored.");
    expect(html).toContain("An empty User Type cell means the user type you choose here.");
  });

  it("is a normal dialog: it has the corner X and the Cancel button", () => {
    expect(html).toContain('aria-label="Close dialog"');
    expect(isDisabled(button(html, "Cancel"))).toBe(false);
    expect(html).not.toContain("sm:max-w-[min(96vw,90rem)]");
  });

  it("shows the message of a refused file", () => {
    expect(view({ step: "choose", error: "The file is larger than 5 MB." })).toContain("The file is larger than 5 MB.");
  });

  it("shows a waiting state while the file is read, and neither box can be changed", () => {
    const waiting = view({ step: "previewing", fileName: "users.xlsx" });
    expect(waiting).toContain('role="status"');
    expect(waiting).toContain("Reading and checking users.xlsx");
    expect(/<input[^>]*type="file"[^>]*disabled=""/.test(waiting) || /<input[^>]*disabled=""[^>]*type="file"/.test(waiting)).toBe(true);
    expect(/<select[^>]*disabled=""[^>]*id="up-type"/.test(waiting) || /<select[^>]*id="up-type"[^>]*disabled=""/.test(waiting)).toBe(true);
  });
});

describe("step 2: the four sections", () => {
  const html = view(check());

  it("is a wide dialog with the summary and the columns that are not used", () => {
    expect(html).toContain("sm:max-w-[min(96vw,90rem)]");
    expect(html).toContain("5 rows");
    expect(html).toMatch(/2 new users, 2 existing users, 1 skipped by the system\. 2 users are not in this file\./);
    expect(html).toContain("Columns the system does not know, so they are ignored: Favourite colour.");
    expect(html).toContain("Columns the system calculates itself, so they are ignored: Duration (Days).");
  });

  it("has New users, Existing users, Not in this file and Skipped by the system, each with its count in the heading, in that order", () => {
    const headings = ["New users (2)", "Existing users (2)", "Not in this file (2)", "Skipped by the system (1)"];
    let at = -1;
    for (const heading of headings) {
      const found = html.indexOf(heading);
      expect(found, heading).toBeGreaterThan(at);
      at = found;
    }
  });

  it("Existing users and Skipped by the system are closed until they are opened; the other two are open", () => {
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
    expect(html).not.toContain("Test Existing");
    expect(html).not.toContain("Employee ID is missing. This row is skipped.");
    const open = view(check(), { open: OPEN });
    expect(open.match(/aria-expanded="true"/g)).toHaveLength(2);
    expect(open).toContain("Test Existing");
    expect(open).toContain("Employee ID is missing. This row is skipped.");
  });

  it("a file with no new user, no existing user and nobody missing says so in each section", () => {
    const empty = view(check(draftOf({ columns: NO_COLUMNS, rows: [row(2, {}, [], { action: "skip", warnings: [warn("userId", "x")] })], summary: { total: 1, create: 0, update: 0, withErrors: 0 }, missing: [] }, "CENTRAL_RND", UPLOADED)), { open: OPEN });
    expect(empty).toContain("New users (0)");
    expect(empty).toContain("The file has no new user.");
    expect(empty).toContain("No user in the file exists yet.");
    expect(empty).toContain("Every active Central RND user is in this file.");
  });

  it("a file with no rows cannot be saved", () => {
    const none = view(check(draftOf({ columns: NO_COLUMNS, rows: [], summary: { total: 0, create: 0, update: 0, withErrors: 0 }, missing: [] }, "CENTRAL_RND", UPLOADED)));
    expect(none).toContain("The file has no rows under the headings.");
    expect(isDisabled(button(none, "Save: add 0, update 0"))).toBe(true);
  });

  it("a notice after a 400 is shown at the top", () => {
    expect(view(check(undefined, { notice: "Some rows still have problems. Nothing was saved." }))).toContain("Some rows still have problems. Nothing was saved.");
  });

  it("leaves the columns note out when every column was understood", () => {
    const clean = draftOf({ ...previewOf(), columns: { matched: [], unknown: [], ignored: [] } }, "CENTRAL_RND", UPLOADED);
    expect(view(check(clean))).not.toContain("so they are ignored");
  });
});

describe("section a: new users", () => {
  const html = view(check());
  const section = between(html, "New users (2)", "Existing users (2)");

  it("has one row for each new user, and none for an existing or skipped user", () => {
    expect(section).toContain("Row 2");
    expect(section).toContain("Row 3");
    expect(section).not.toContain("Row 4");
    expect(section).not.toContain("Row 6");
  });

  it("each row has an Add / Skip choice of two radio buttons, set to Add, named for its row", () => {
    for (const n of [2, 3]) {
      expect(checked(radio(section, `up-decision-${n}`, "add"))).toBe(true);
      expect(checked(radio(section, `up-decision-${n}`, "skip"))).toBe(false);
    }
    expect(section).toContain("Row 2, BS1001: add or skip this user");
    expect(section.match(/<fieldset/g)!.length).toBeGreaterThanOrEqual(2);
  });

  it("has the buttons Add all and Skip all", () => {
    expect(section).toContain('aria-label="Add all new users"');
    expect(section).toContain('aria-label="Skip all new users"');
    expect(button(section, "Add all")).not.toBe("");
    expect(button(section, "Skip all")).not.toBe("");
  });

  it("a row set to Skip is grey, says it is not checked, and its radio shows Skip", () => {
    const skipped = between(view(check(setDecision(sample(), 3, "skip"))), "New users (2)", "Existing users (2)");
    expect(checked(radio(skipped, "up-decision-3", "skip"))).toBe(true);
    expect(checked(radio(skipped, "up-decision-3", "add"))).toBe(false);
    expect(skipped).toContain('data-skipped="true"');
    expect(skipped).toContain("bg-slate-50 text-muted");
    expect(skipped).toContain("Skipped: not checked, not saved");
    // no box and no message in a skipped row: row 3's red and yellow cells are plain text now
    expect(skipped).not.toContain('aria-label="Employee Name, row 3"');
    expect(skipped).not.toContain("Name is required.");
    expect(skipped).toContain('aria-label="Position, row 2"'); // row 2 is still set to Add
  });

  it("a red cell shows the problem as text, is marked invalid and is linked to its message", () => {
    expect(section).toContain("Name is required.");
    expect(section).toContain('aria-label="Employee Name, row 3"');
    expect(section).toContain('aria-invalid="true"');
    expect(section).toContain('aria-describedby="up-3-name-error"');
    expect(section).toContain('id="up-3-name-error"');
    expect(section).toContain("bg-red-50");
    expect(section).toContain("Problem: ");
  });

  it("a yellow cell says 'Will be: ...' for an empty position, attendance mode and onboarding date", () => {
    expect(section).toContain("Will be: Other (Not set)");
    expect(section).toContain("Will be: Physical");
    expect(section).toContain("Will be: 30/12/2026");
    expect(section).toContain("bg-amber-50");
    expect(section).toContain("Warning: ");
    for (const key of ["position", "attendanceMode", "onboardDate"]) {
      expect(section).toContain(`id="up-2-${key}-note"`);
      expect(section).toContain(`aria-describedby="up-2-${key}-note"`);
    }
  });

  it("a yellow cell with a warning shows the warning text, and what it will be", () => {
    expect(section).toContain("Position &quot;Data Scientist&quot; was not understood");
    expect(section).toContain("In the file: ");
    expect(section).toContain("Data Scientist");
    const row3 = section.slice(section.indexOf("Row 3"));
    expect(row3).toContain("Will be: Other (Not set)");
  });

  it("once the PM fills a yellow cell it is no longer yellow, and says nothing of a default", () => {
    const filled = editCell(editCell(sample(), 2, "position", "QA"), 2, "attendanceMode", "ONLINE");
    const row2 = between(view(check(filled)), "Row 2", "Row 3");
    expect(row2).not.toContain("Will be: Other (Not set)");
    expect(row2).not.toContain("Will be: Physical");
    expect(row2).toContain("Will be: 30/12/2026"); // the onboarding date is still empty
  });

  it("every box has a name: the column and the row", () => {
    for (const label of ["Employee Name, row 3", "Position, row 2", "Attendance Mode, row 2", "Onboarding Date, row 2", "Position, row 3"]) expect(section).toContain(`aria-label="${label}"`);
  });

  it("the position is a dropdown with the four positions and Other, and the dates are date boxes", () => {
    for (const label of ["Frontend", "Backend", "Full Stack", "QA", "Other"]) expect(section).toContain(`>${label}</option>`);
    expect(section).toContain('type="date"');
  });

  it("offers 'Fill all empty' for a column with empty red cells, with how many", () => {
    expect(section).toContain('aria-label="Fill all empty Employee Name cells (1)"');
    expect(section).not.toContain("Fill all empty Position cells");
    expect(section).not.toContain("Fill all empty Employee ID");
  });

  it("the teams column is a list of the workspace's teams to choose from, or says they are loading", () => {
    const withTeamWarning = draftOf({ ...previewOf(), rows: [row(2, { teams: [] }, [], { warnings: [warn("teams", 'Team "Team Nowhere" was not found. It was skipped.')] })] }, "CENTRAL_RND", UPLOADED);
    const ready = view(check(withTeamWarning));
    expect(ready).toContain("Team Alpha");
    expect(ready).toContain("Team Beta");
    expect(ready).toContain('type="checkbox"');
    expect(ready).toContain("Team &quot;Team Nowhere&quot; was not found. It was skipped.");
    expect(view(check(withTeamWarning), { teams: { status: "loading" } })).toContain("Loading teams…");
    expect(view(check(withTeamWarning), { teams: { status: "error", error: "Could not load the teams." } })).toContain("Could not load the teams.");
  });

  it("Other asks for the name of the position, and does not block Save", () => {
    const d = editCell(editCell(sample(), 3, "name", "Test User Two"), 2, "position", "OTHER");
    const other = view(check(d));
    expect(other).toContain('aria-label="Position name, row 2"');
    expect(isDisabled(button(other, "Save: add 2, update 2"))).toBe(false);
  });
});

describe("section b: existing users", () => {
  const open = view(check(), { open: OPEN });
  const section = between(open, "Existing users (2)", "Not in this file (2)");

  it("shows what changes, current → new, and says which cells keep the current value", () => {
    expect(section).toContain("Planned Status:");
    expect(section).toContain("Old plan");
    expect(section).toContain("New plan");
    expect(section).toContain("→");
    expect(section).toContain("Empty in the file, so keep current: ");
  });

  it("shows the warning of the API, with a word as well as a colour", () => {
    expect(section).toContain("Email not changed: used by another account");
    expect(section).toContain(">Warning<");
    expect(section).not.toContain("test.taken@example.com"); // the email is not a change: the API does not apply it
    expect(section).toContain("1 with warnings");
  });

  it("a user with nothing to change says so", () => {
    expect(section).toContain("Nothing changes.");
  });

  it("an existing user's problem is shown with its text, and cannot be fixed here", () => {
    const d = draftOf({ ...previewOf(), rows: [row(2, { userId: "BS2001" }, [{ field: "userId", message: "This Employee ID is used more than once in the file." }], { action: "update", current: values({ userId: "BS2001" }) })] }, "CENTRAL_RND", UPLOADED);
    const closed = view(check(d));
    expect(closed).toContain("1 with problems"); // visible even while the section is closed
    const shown = view(check(d), { open: OPEN });
    expect(shown).toContain("This Employee ID is used more than once in the file.");
    expect(shown).toContain("correct the file and choose it again");
  });
});

describe("section c: not in this file", () => {
  const html = view(check());
  const section = between(html, "Not in this file (2)", "Skipped by the system (1)");

  it("lists Employee ID, name, email, bill type, SBU and non-billed date, with Keep and Archive for each", () => {
    for (const heading of ["Employee ID", "Name", "Email", "Bill Type", "SBU", "Non-Billed Date"]) expect(section).toContain(`>${heading}<`);
    expect(section).toContain("BS3001");
    expect(section).toContain("Missing BS3001");
    expect(section).toContain("bs3001@example.com");
    expect(section).toContain("Billed");
    expect(section).toContain("SBU 1");
    expect(section).toContain("01/11/2026");
    expect(section).toContain("BS3002");
  });

  it("each user is set to Keep, with two radio buttons", () => {
    for (const id of ["BS3001", "BS3002"]) {
      expect(checked(radio(section, `up-missing-${id}`, "keep"))).toBe(true);
      expect(checked(radio(section, `up-missing-${id}`, "archive"))).toBe(false);
    }
    expect(section).toContain("BS3001, Missing BS3001: keep or archive");
  });

  it("has Archive all and Keep all", () => {
    expect(section).toContain('aria-label="Archive all users who are not in this file"');
    expect(section).toContain('aria-label="Keep all users who are not in this file"');
  });

  it("asks for no reason and no note while every user is kept", () => {
    expect(section).not.toContain("up-archive-reason");
    expect(section).not.toContain("up-archive-note");
  });

  it("with at least one user set to Archive, asks for a reason and a note; the note is prefilled with the user type and the upload day", () => {
    const archiving = view(check(setMissingChoice(sample(), "BS3002", "archive")));
    const form = between(archiving, "Archive 1 user", "Skipped by the system (1)");
    expect(checked(radio(archiving, "up-missing-BS3002", "archive"))).toBe(true);
    expect(form).toContain('<label for="up-archive-reason"');
    expect(form).toContain('<label for="up-archive-note"');
    for (const label of ["Completed training", "Moved to SBU", "Moved to another side", "Left the company", "Other"]) expect(form).toContain(`>${label}</option>`);
    expect(form).toMatch(/<textarea[^>]*id="up-archive-note"[^>]*maxLength="500"|<textarea[^>]*maxLength="500"[^>]*id="up-archive-note"/i);
    expect(form).toContain("Not in the Central RND file uploaded on 30/12/2026.</textarea>");
    expect(form).toContain("Up to 500 characters.");
    expect(view(check(setAllMissing(sample(), "archive")))).toContain("Archive 2 users");
  });

  it("the prefilled note names the user type of the file", () => {
    const trainee = view(check(setAllMissing(sample("TRAINEE"), "archive")));
    expect(trainee).toContain("Not in the Trainee file uploaded on 30/12/2026.</textarea>");
  });

  it("a note that is empty is marked as a problem with text", () => {
    const empty = view(check(setArchiveNote(setMissingChoice(sample(), "BS3001", "archive"), "")));
    expect(empty).toContain("Write a note: why are these users archived?");
    expect(empty).toContain('aria-invalid="true"');
  });

  it("the message of a 400 about an archive target is above the section's list", () => {
    const refused = { ...setMissingChoice(sample(), "BS3001", "archive"), archiveError: "BS3001 is in the file, so it cannot be archived." };
    const markup = view(check(refused));
    expect(markup).toContain("BS3001 is in the file, so it cannot be archived.");
    expect(markup.indexOf("BS3001 is in the file")).toBeGreaterThan(markup.indexOf("Not in this file (2)"));
    expect(markup.indexOf("BS3001 is in the file")).toBeLessThan(markup.indexOf(">Employee ID<", markup.indexOf("Not in this file (2)")));
    expect(view(check())).not.toContain("so it cannot be archived");
  });
});

describe("section d: skipped by the system", () => {
  it("lists each skipped row with the system's reason, once it is opened", () => {
    const open = view(check(), { open: OPEN });
    const section = open.slice(open.indexOf("Skipped by the system (1)"));
    expect(section).toContain("Row 6");
    expect(section).toContain("No Employee ID");
    expect(section).toContain("Test Nobody");
    expect(section).toContain("Employee ID is missing. This row is skipped.");
  });
});

describe("the Save button", () => {
  it("says what will happen: how many are added and updated, and the skip counts sit next to it", () => {
    const html = view(check(editCell(sample(), 3, "name", "Test User Two")));
    expect(button(html, "Save: add 2, update 2")).not.toBe("");
    expect(html).toContain("Skipped: 0 by you, 1 by the system");
    expect(html).toContain('id="upload-skip-count"');
    const some = view(check(setDecision(sample(), 3, "skip")));
    expect(button(some, "Save: add 1, update 2")).not.toBe("");
    expect(some).toContain("Skipped: 1 by you, 1 by the system");
  });

  it("names the archive when users are chosen", () => {
    const html = view(check(editCell(setMissingChoice(sample(), "BS3001", "archive"), 3, "name", "Test User Two")));
    expect(button(html, "Save: add 2, update 2, archive 1")).not.toBe("");
  });

  it("is disabled while a row set to Add has an empty required cell, and says how many problems are left", () => {
    const html = view(check());
    expect(isDisabled(button(html, "Save: add 2, update 2"))).toBe(true);
    expect(html).toContain("1 problem left. 1 of them must be filled in before you can save.");
  });

  it("is open when that row is set to Skip, or its cell is filled; a skipped row blocks nothing", () => {
    expect(isDisabled(button(view(check(setDecision(sample(), 3, "skip"))), "Save: add 1, update 2"))).toBe(false);
    expect(isDisabled(button(view(check(editCell(sample(), 3, "name", "Test User Two"))), "Save: add 2, update 2"))).toBe(false);
    expect(isDisabled(button(view(check(fillEmpty(sample(), "name", "Test User Two"))), "Save: add 2, update 2"))).toBe(false);
  });

  it("is disabled when users are set to Archive and the note is empty, and open again with a note or with Keep", () => {
    const base = editCell(sample(), 3, "name", "Test User Two");
    const archiving = setMissingChoice(base, "BS3001", "archive");
    expect(isDisabled(button(view(check(archiving)), "Save: add 2, update 2, archive 1"))).toBe(false);
    const noNote = setArchiveNote(archiving, "  ");
    const html = view(check(noNote));
    expect(isDisabled(button(html, "Save: add 2, update 2, archive 1"))).toBe(true);
    expect(html).toContain("Write a note for the users you archive.");
    expect(isDisabled(button(view(check(setMissingChoice(noNote, "BS3001", "keep"))), "Save: add 2, update 2"))).toBe(false);
  });

  it("the departure date is required for a Trainee file but not for a Central RND file", () => {
    const noDeparture = draftOf({ columns: NO_COLUMNS, rows: [row(2, { departureDate: null, resource: null }, [{ field: "departureDate", message: "Departure date is required." }])], summary: { total: 1, create: 1, update: 0, withErrors: 1 }, missing: [] }, "TRAINEE", UPLOADED);
    expect(isDisabled(button(view(check(noDeparture)), "Save: add 1, update 0"))).toBe(true);
    expect(isDisabled(button(view(check(editCell(noDeparture, 2, "departureDate", "2027-06-30"))), "Save: add 1, update 0"))).toBe(false);
    expect(isDisabled(button(view(check({ ...noDeparture, userType: "CENTRAL_RND" })), "Save: add 1, update 0"))).toBe(false);
  });
});

describe("a long file", () => {
  const manyNew = Array.from({ length: 120 }, (_, i) => row(i + 2, { userId: `BS${3000 + i}`, name: null }, [{ field: "name", message: "Name is required." }]));
  const manyExisting = Array.from({ length: 70 }, (_, i) => row(200 + i, { userId: `BS${5000 + i}` }, [], { action: "update", current: values({ userId: `BS${5000 + i}` }) }));
  const manySkipped = Array.from({ length: 60 }, (_, i) => row(300 + i, { userId: null }, [], { action: "skip", warnings: [warn("userId", "Employee ID is missing. This row is skipped.")] }));
  const manyMissing = Array.from({ length: 80 }, (_, i) => missing(`BS${7000 + i}`));
  const long = draftOf({ columns: NO_COLUMNS, rows: [...manyNew, ...manyExisting, ...manySkipped], summary: { total: 250, create: 120, update: 70, withErrors: 120 }, missing: manyMissing }, "CENTRAL_RND", UPLOADED);

  it("shows the first 50 rows of every section, says how many there are and offers 50 more", () => {
    const html = view(check(long), { open: OPEN });
    expect(html).toContain(`Showing ${ROWS_PER_PAGE} of 120 new users.`);
    expect(html).toContain(`Showing ${ROWS_PER_PAGE} of 70 existing users.`);
    expect(html).toContain(`Showing ${ROWS_PER_PAGE} of 80 users who are not in this file.`);
    expect(html).toContain(`Showing ${ROWS_PER_PAGE} of 60 skipped rows.`);
    // every section has its own "Show more": 120 new users leave 70 (a page of 50), 70 existing leave 20, 80 missing leave 30, 60 skipped leave 10
    for (const more of ["Show 50 more", "Show 20 more", "Show 30 more", "Show 10 more"]) expect(html.match(new RegExp(more, "g")), more).toHaveLength(1);
    expect(html.match(/Show \d+ more/g)).toHaveLength(4);
    expect(html.match(/aria-label="Employee Name, row \d+"/g)).toHaveLength(ROWS_PER_PAGE);
    expect(html.match(/<input[^>]*name="up-decision-\d+"[^>]*value="add"/g)).toHaveLength(ROWS_PER_PAGE);
    expect(html.match(/<input[^>]*name="up-missing-BS\d+"[^>]*value="keep"/g)).toHaveLength(ROWS_PER_PAGE);
  });

  it("shows more of one section when its page is raised, and no more of the others", () => {
    const html = view(check(long), { shown: { ...FIRST_PAGES, created: 100 }, open: OPEN });
    expect(html).toContain("Showing 100 of 120 new users.");
    expect(html).toContain("Show 20 more");
    expect(html.match(/aria-label="Employee Name, row \d+"/g)).toHaveLength(100);
    expect(html).toContain(`Showing ${ROWS_PER_PAGE} of 70 existing users.`);
  });

  it("Add all and Skip all still stand for every new user, not only the ones shown (the handler gets the choice, the draft changes all)", () => {
    const html = view(check(long));
    expect(html).toContain('aria-label="Add all new users"');
    expect(html).toContain("New users (120)");
  });
});

describe("saving", () => {
  const saving = view(check(editCell(sample(), 3, "name", "Test User Two"), { saving: true }));

  it("says how many rows are saved and that it can take a minute, and the dialog cannot be closed", () => {
    expect(saving).toContain("Saving 5 rows. A large file can take up to a minute; keep this page open.");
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
    expect(view({ step: "result", created: 1, updated: 0, skipped: 0, archived: 0, emailNotSent: [] })).toContain('aria-label="Close dialog"');
  });
});

describe("step 3: the result, and a failure", () => {
  it("says how many were added, updated, skipped and archived, and there is nothing else to do when every email was sent", () => {
    const html = view({ step: "result", created: 3, updated: 1, skipped: 2, archived: 4, emailNotSent: [] });
    expect(html).toContain("Added 3, updated 1, skipped 2, archived 4.");
    expect(html).not.toContain("did not get their account email");
    expect(button(html, "Close")).not.toBe("");
  });

  it("lists the users whose account email was not sent and says what to do", () => {
    const html = view({ step: "result", created: 2, updated: 0, skipped: 0, archived: 0, emailNotSent: [{ userId: "BS1002", name: "Test User Two" }] });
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
    const stages: Stage[] = [startStage(), { step: "previewing", fileName: "users.xlsx" }, check(), check(undefined, { saving: true }), { step: "failed", message: "x" }, { step: "result", created: 1, updated: 0, skipped: 0, archived: 0, emailNotSent: [] }];
    for (const stage of stages) expect(view(stage, { open: OPEN })).not.toMatch(/password|<input[^>]*type="password"/i);
  });
});
