import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// The address of the page, as useSearchParams gives it. Each test sets the part after the "?".
const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(address.query) }));

import ERPPage from "@/features/attendance/pages/ErpPage";
import { erpTabOf } from "@/features/attendance/erp-tab";

/** The tab the page draws as selected (aria-selected="true"), by its label, and the labels of the other tabs. */
function selectedTab(query: string): string {
  address.query = query;
  const html = renderToStaticMarkup(<ERPPage />);
  const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>([^<]*)<\/button>/g)].map((m) => ({ label: m[1]!, selected: /aria-selected="true"/.test(m[0]) }));
  expect(tabs.map((t) => t.label)).toEqual(["Leave request", "ERP attendance", "Reconciliation request"]);
  const selected = tabs.filter((t) => t.selected).map((t) => t.label);
  expect(selected).toHaveLength(1);
  return selected[0]!;
}

describe("the tab a ?tab= value names", () => {
  it("knows the three tabs of the trainee page and nothing else", () => {
    expect(erpTabOf("leave")).toBe("leave");
    expect(erpTabOf("erp")).toBe("erp");
    expect(erpTabOf("reconciliation")).toBe("reconciliation");
    for (const other of [null, "", "Leave", "LEAVE", "leaves", "teams", "../leave", "leave&tab=erp"]) expect(erpTabOf(other)).toBeNull();
  });
});

describe("the trainee page ERP opens the tab the address names", () => {
  it("opens the leave part for ?tab=leave (the link of the 'Leave decided' notice in the bell)", () => {
    expect(selectedTab("tab=leave")).toBe("Leave request");
  });

  it("shows the leave request form and the list of the trainee's own leave on that tab", () => {
    address.query = "tab=leave";
    const html = renderToStaticMarkup(<ERPPage />);
    expect(html).toContain("Request leave");
    expect(html).not.toContain("Attendance is fetched from the Brain Station 23 ERP API");
  });

  it("opens the ERP attendance tab for ?tab=erp (View Attendance History on the dashboard) and the reconciliation tab for ?tab=reconciliation", () => {
    expect(selectedTab("tab=erp")).toBe("ERP attendance");
    expect(selectedTab("tab=reconciliation")).toBe("Reconciliation request");
  });

  it("opens the leave part when there is no tab, or a tab the page does not have", () => {
    expect(selectedTab("")).toBe("Leave request");
    expect(selectedTab("tab=teams")).toBe("Leave request");
    expect(selectedTab("other=erp")).toBe("Leave request");
  });

  it("reads the address it is given, not the address of the browser (there is none here, as after a click inside the app)", () => {
    expect(typeof window).toBe("undefined");
    expect(selectedTab("tab=erp")).toBe("ERP attendance");
  });
});
