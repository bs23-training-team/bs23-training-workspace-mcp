import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ExcelSheet } from "@/features/sprint/components/excel-sheet";

const html = renderToStaticMarkup(
  <ExcelSheet
    teamName="Team Alpha"
    members={[{ userId: "BS2203", name: "Demo Trainee", traineeId: "BS2203" }]}
    days={["2026-11-02"]}
    weekStart="2026-11-02"
    today="2026-11-02"
    stateOf={() => ({ value: "", stored: false, dirty: false, disabled: false })}
    onEdit={() => undefined}
    onHistory={() => undefined}
    weekTabs={[{ weekStart: "2026-11-02", label: "02 Nov – 08 Nov" }]}
    onSelectWeek={() => undefined}
    onAddSprint={() => undefined}
    rangeLabel="02 Nov"
    statusLabel="Saved"
  />,
);

describe("ExcelSheet header", () => {
  const head = html.slice(html.indexOf("<thead"), html.indexOf("</thead>"));

  it("the empty corner cell is a plain cell and nothing in the header is hidden from screen readers", () => {
    expect(head).not.toContain("aria-hidden");
    expect(head).toMatch(/<tr><td class="[^"]*sticky left-0 z-30 h-5 w-9 min-w-9[^"]*"><\/td><th scope="col"/);
  });

  it("still lists the column letters and the real column names", () => {
    expect(head).toContain(">A</th>");
    expect(head).toContain(">B</th>");
    expect(head).toContain("Name");
    expect(head).toContain("Sprint Plan Tasks");
  });

  it("the source has no aria-hidden on a table cell", () => {
    expect(readFileSync("src/features/sprint/components/excel-sheet.tsx", "utf8")).not.toMatch(/<t[dh][^>]*aria-hidden/);
  });
});
