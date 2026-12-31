import { describe, expect, it } from "vitest";
import type { UserExportRow } from "@bs23/contracts";
import { EXPORT_HEAD, EXPORT_WIDTHS, exportRow, exportSheet } from "@/features/directory/export-sheet";

function row(overrides: Partial<UserExportRow> = {}): UserExportRow {
  return {
    userId: "BS23002",
    name: "Demo Central RND",
    email: "central@example.com",
    position: "BACKEND",
    resource: "CENTRAL_RND",
    skills: ["Node.js", "SQL"],
    teams: ["Team Alpha"],
    onboardDate: "2026-01-05",
    departureDate: null,
    expertise: "Node.js, SQL",
    billType: "Non-billed",
    nonBilledSince: "2026-12-01",
    sbu: "SBU 1",
    plannedStatus: "Continues on the portal",
    durationDays: 29,
    experience: "3 years",
    notes: "Works on the billing service",
    ...overrides,
  };
}

const at = (cells: string[], name: (typeof EXPORT_HEAD)[number]) => cells[EXPORT_HEAD.indexOf(name)];

describe("the columns of the export", () => {
  it("keep the old ten and add the Central R&D columns with the names of the PM's file, Planned Status and Duration (Days) included", () => {
    expect([...EXPORT_HEAD]).toEqual([
      "Name", "User ID", "Email", "Position", "Resources", "Skills", "Teams", "Onboarding date", "Departure date", "Tenure",
      "Expertise", "Bill Type", "Non-Billed Date", "SBU", "Planned Status", "Duration (Days)", "Yrs of Experience", "Note",
    ]);
    expect(EXPORT_WIDTHS).toHaveLength(EXPORT_HEAD.length);
  });

  it("every row has one cell for each column, for a Central R&D user and for any other", () => {
    expect(exportRow(row())).toHaveLength(EXPORT_HEAD.length);
    expect(exportRow(row({ resource: "TRAINEE" }))).toHaveLength(EXPORT_HEAD.length);
  });

  it("writes the Central R&D values as saved, the date like the other dates, and Duration (Days) as the calculated number", () => {
    const cells = exportRow(row());
    expect(at(cells, "Expertise")).toBe("Node.js, SQL");
    expect(at(cells, "Bill Type")).toBe("Non-billed");
    expect(at(cells, "Non-Billed Date")).toBe("1 Dec 2026");
    expect(at(cells, "SBU")).toBe("SBU 1");
    expect(at(cells, "Planned Status")).toBe("Continues on the portal");
    expect(at(cells, "Duration (Days)")).toBe("29");
    expect(at(cells, "Yrs of Experience")).toBe("3 years");
    expect(at(cells, "Note")).toBe("Works on the billing service");
    expect(at(cells, "Resources")).toBe("Central RND");
    expect(at(cells, "Departure date")).toBe("Not set");
  });

  it("writes 0 for the day itself, and nothing at all for a user with no days", () => {
    expect(at(exportRow(row({ durationDays: 0 })), "Duration (Days)")).toBe("0");
    expect(at(exportRow(row({ durationDays: null })), "Duration (Days)")).toBe("");
  });

  it("leaves the Central R&D cells empty for a user who has none, without the word null", () => {
    const cells = exportRow(row({ resource: "TRAINEE", expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, durationDays: null, experience: null, notes: null }));
    expect(cells.slice(10)).toEqual(["", "", "", "", "", "", "", ""]);
    expect(cells.join("|")).not.toContain("null");
  });
});

describe("the sheet", () => {
  it("starts with a bold heading row, then one row for each user", () => {
    const sheet = exportSheet([row(), row({ userId: "BS23005" })]);
    expect(sheet).toHaveLength(3);
    expect(sheet[0].map((cell) => cell.value)).toEqual([...EXPORT_HEAD]);
    expect(sheet[0].every((cell) => cell.fontWeight === "bold")).toBe(true);
    expect(sheet[1].map((cell) => cell.value)).toEqual(exportRow(row()));
    expect(sheet[2][1].value).toBe("BS23005");
  });

  it("makes every cell a plain string cell, the heading row and every row of every user", () => {
    const sheet = exportSheet([row(), row({ durationDays: 0 }), row({ durationDays: null, resource: "TRAINEE", expertise: null })]);
    for (const line of sheet) for (const cell of line) expect(typeof cell.value, JSON.stringify(cell)).toBe("string");
  });

  it("writes a value that starts with =, +, - or @ as that exact text, with no apostrophe added", () => {
    const risky = ['=HYPERLINK("http://example.invalid")', "=1+1", "+1 555 0100", "-2+3", "@cmd"];
    const [, line] = exportSheet([
      row({ name: risky[0], email: risky[1], customPosition: risky[2], skills: [risky[3]], teams: [risky[4]], expertise: risky[1], billType: risky[2], sbu: risky[3], plannedStatus: risky[0], experience: risky[4], notes: risky[1] }),
    ]);
    const value = (name: (typeof EXPORT_HEAD)[number]) => line[EXPORT_HEAD.indexOf(name)].value;
    expect(value("Name")).toBe('=HYPERLINK("http://example.invalid")');
    expect(value("Email")).toBe("=1+1");
    expect(value("Position")).toBe("+1 555 0100");
    expect(value("Skills")).toBe("-2+3");
    expect(value("Teams")).toBe("@cmd");
    expect(value("Expertise")).toBe("=1+1");
    expect(value("Planned Status")).toBe('=HYPERLINK("http://example.invalid")');
    expect(value("Note")).toBe("=1+1");
    for (const cell of line) {
      expect(typeof cell.value).toBe("string");
      expect(cell.value.startsWith("'")).toBe(false);
    }
  });
});
