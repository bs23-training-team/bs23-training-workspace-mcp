import { describe, expect, it } from "vitest";
import type { UserExportRow } from "@bs23/contracts";
import { EXPORT_HEAD, EXPORT_WIDTHS, exportRow, guardFormula } from "./export-sheet";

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
    duration: "6 months",
    experience: "3 years",
    notes: "Works on the billing service",
    ...overrides,
  };
}

describe("the columns of the export", () => {
  it("keep the old ten and add Expertise, Bill Type, Non-billed Since, SBU, Duration, Experience and Notes", () => {
    expect([...EXPORT_HEAD]).toEqual([
      "Name", "User ID", "Email", "Position", "Resources", "Skills", "Teams", "Onboarding date", "Departure date", "Tenure",
      "Expertise", "Bill Type", "Non-billed Since", "SBU", "Duration", "Experience", "Notes",
    ]);
    expect(EXPORT_WIDTHS).toHaveLength(EXPORT_HEAD.length);
  });

  it("every row has one cell for each column, for a Central R&D user and for any other", () => {
    expect(exportRow(row())).toHaveLength(EXPORT_HEAD.length);
    expect(exportRow(row({ resource: "TRAINEE" }))).toHaveLength(EXPORT_HEAD.length);
  });

  it("writes the Central R&D values as saved, the date like the other dates", () => {
    const cells = exportRow(row());
    const at = (name: (typeof EXPORT_HEAD)[number]) => cells[EXPORT_HEAD.indexOf(name)];
    expect(at("Expertise")).toBe("Node.js, SQL");
    expect(at("Bill Type")).toBe("Non-billed");
    expect(at("Non-billed Since")).toBe("1 Dec 2026");
    expect(at("SBU")).toBe("SBU 1");
    expect(at("Duration")).toBe("6 months");
    expect(at("Experience")).toBe("3 years");
    expect(at("Notes")).toBe("Works on the billing service");
    expect(at("Resources")).toBe("Central RND");
    expect(at("Departure date")).toBe("Not set");
  });

  it("leaves the Central R&D cells empty for a user who has none, without the word null", () => {
    const cells = exportRow(row({ resource: "TRAINEE", expertise: null, billType: null, nonBilledSince: null, sbu: null, duration: null, experience: null, notes: null }));
    expect(cells.slice(10)).toEqual(["", "", "", "", "", "", ""]);
    expect(cells.join("|")).not.toContain("null");
  });
});

describe("the formula guard", () => {
  it("puts an apostrophe in front of a text that starts with =, +, - or @", () => {
    expect(guardFormula("=SUM(A1:A9)")).toBe("'=SUM(A1:A9)");
    expect(guardFormula("+1 555 0100")).toBe("'+1 555 0100");
    expect(guardFormula("-2+3")).toBe("'-2+3");
    expect(guardFormula("@cmd")).toBe("'@cmd");
  });

  it("leaves every other text as it is", () => {
    for (const text of ["", "Billed", "a=b", "x+y", "1 Dec 2026", "Not set", "'quoted", " =space first", "—"]) expect(guardFormula(text)).toBe(text);
  });

  it("guards every text column of a row, not only the Central R&D ones", () => {
    const cells = exportRow(
      row({
        name: "=HYPERLINK(\"http://example.invalid\")",
        email: "-x@example.com",
        customPosition: "+Custom",
        skills: ["@skill"],
        teams: ["=Team"],
        expertise: "=1+1",
        billType: "+Billed",
        sbu: "-SBU",
        duration: "@6m",
        experience: "=3y",
        notes: "-note",
      }),
    );
    const at = (name: (typeof EXPORT_HEAD)[number]) => cells[EXPORT_HEAD.indexOf(name)];
    for (const name of ["Name", "Email", "Position", "Skills", "Teams", "Expertise", "Bill Type", "SBU", "Duration", "Experience", "Notes"] as const) {
      expect(at(name), name).toMatch(/^'[=+\-@]/);
    }
    // a guarded cell keeps the text after the apostrophe exactly as written
    expect(at("Name")).toBe("'=HYPERLINK(\"http://example.invalid\")");
    expect(at("Notes")).toBe("'-note");
  });

  it("no cell of a row starts with a formula character", () => {
    const risky = "=1+1";
    const cells = exportRow(row({ name: risky, email: risky, customPosition: risky, skills: [risky], teams: [risky], expertise: risky, billType: risky, sbu: risky, duration: risky, experience: risky, notes: risky, userId: risky }));
    expect(cells.filter((cell) => /^[=+\-@]/.test(cell))).toEqual([]);
  });
});
