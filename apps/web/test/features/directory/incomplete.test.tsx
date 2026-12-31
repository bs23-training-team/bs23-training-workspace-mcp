import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { AutoFilledField, UserListItem, UserProfileResponse } from "@bs23/contracts";

// Dialogs draw into document.body through a portal. These tests render them in place, with no browser.
vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), createPortal: (children: unknown) => children }));
vi.stubGlobal("document", { body: {} });

import { IncompleteBadge, IncompleteNote } from "@/features/directory/components/incomplete-mark";
import { EditUserDialog } from "@/features/directory/components/edit-user-dialog";
import { UsersTable } from "@/features/directory/components/users-table";
import { DEFAULT_FIELD_NOTE, incompleteText, isAutoFilled, isIncomplete, listOfFields } from "@/features/directory/incomplete";
import { DEFAULT_SORT } from "@/features/directory/central-rnd";

// Every name, email and ID here is made up.
const noop = () => undefined;
const ALL: AutoFilledField[] = ["position", "attendanceMode", "onboardDate"];

function listItem(over: Partial<UserListItem> = {}): UserListItem {
  return {
    userId: "BS1001", name: "Test User One", email: "test.one@example.com", photoPath: null, position: "OTHER", customPosition: "Not set", resource: "CENTRAL_RND", skills: [],
    onboardDate: "2026-12-30", departureDate: null, latestFeedback: null, managedByYou: true, expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, durationDays: null, experience: null, notes: null,
    ...over,
  };
}
const table = (rows: UserListItem[]) => renderToStaticMarkup(<UsersTable rows={rows} central={false} loading={false} sort={DEFAULT_SORT} onSort={noop} progressOf={() => ({ kind: "loading" })} onAction={noop} />);

const profile = (over: Partial<UserProfileResponse> = {}): UserProfileResponse =>
  ({
    userId: "BS1001", name: "Test User One", email: "test.one@example.com", photoPath: null, position: "OTHER", customPosition: "Not set", resource: "CENTRAL_RND", attendanceMode: "PHYSICAL", onboardDate: "2026-12-30",
    departureDate: null, archivedAt: null, teams: [], skills: [], feedback: [], managedByYou: true, expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, durationDays: null, experience: null, notes: null,
    ...over,
  }) as unknown as UserProfileResponse;

describe("the words of the Incomplete mark", () => {
  it("names the fields, whatever how many", () => {
    expect(listOfFields(["position"])).toBe("Position");
    expect(listOfFields(["position", "onboardDate"])).toBe("Position and Onboarding date");
    expect(listOfFields(ALL)).toBe("Position, Attendance mode and Onboarding date");
    expect(incompleteText(ALL)).toBe("Position, Attendance mode and Onboarding date were filled with a default by an upload.");
    expect(incompleteText(["attendanceMode"])).toBe("Attendance mode was filled with a default by an upload.");
  });

  it("a user is Incomplete only when the list has a field", () => {
    expect(isIncomplete(ALL)).toBe(true);
    expect(isIncomplete([])).toBe(false);
    expect(isIncomplete(undefined)).toBe(false);
    expect(isIncomplete(null)).toBe(false);
    expect(isAutoFilled(["position"], "position")).toBe(true);
    expect(isAutoFilled(["position"], "onboardDate")).toBe(false);
    expect(isAutoFilled(undefined, "position")).toBe(false);
  });
});

describe("the badge", () => {
  it("is a small amber 'Incomplete' with the fields in its tooltip, and in text a screen reader hears", () => {
    const html = renderToStaticMarkup(<IncompleteBadge fields={ALL} />);
    expect(html).toContain("Incomplete");
    expect(html).toContain("bg-amber-50");
    expect(html).toContain('title="Position, Attendance mode and Onboarding date were filled with a default by an upload."');
    expect(html).toContain("sr-only");
  });

  it("is nothing when the list is empty or missing", () => {
    expect(renderToStaticMarkup(<IncompleteBadge fields={[]} />)).toBe("");
    expect(renderToStaticMarkup(<IncompleteBadge />)).toBe("");
  });
});

describe("All Users", () => {
  it("shows the badge next to the name of an Incomplete user only", () => {
    const html = table([listItem({ autoFilledFields: ["position", "onboardDate"] }), listItem({ userId: "BS1002", name: "Test User Two", autoFilledFields: [] }), listItem({ userId: "BS1003", name: "Test User Three" })]);
    expect(html.match(/>Incomplete</g)).toHaveLength(1);
    const first = html.slice(html.indexOf("Test User One"), html.indexOf("Test User Two"));
    expect(first).toContain("Incomplete");
    expect(first).toContain('title="Position and Onboarding date were filled with a default by an upload."');
    expect(html.slice(html.indexOf("Test User Two"))).not.toContain("Incomplete");
  });

  it("shows no badge at all when no user has a default (after Edit user saved, the list has an empty list)", () => {
    expect(table([listItem({ autoFilledFields: [] }), listItem({ userId: "BS1002" })])).not.toContain("Incomplete");
  });
});

describe("the profile", () => {
  it("has a note at the top that names the fields and says how to clear it", () => {
    const html = renderToStaticMarkup(<IncompleteNote fields={ALL} />);
    expect(html).toContain("Incomplete");
    expect(html).toContain("Position, Attendance mode and Onboarding date were filled with a default by an upload.");
    expect(html).toContain("Edit user");
    expect(html).toContain("bg-amber-50");
  });

  it("has no note when the list is empty", () => {
    expect(renderToStaticMarkup(<IncompleteNote fields={[]} />)).toBe("");
    expect(renderToStaticMarkup(<IncompleteNote />)).toBe("");
  });

  it("the profile page shows the note from the profile's own list, above the name", () => {
    const page = readFileSync("src/features/directory/pages/UserProfilePage.tsx", "utf8");
    expect(page).toContain("<IncompleteNote fields={p.autoFilledFields} />");
    expect(page.indexOf("<IncompleteNote")).toBeLessThan(page.indexOf("<h1"));
  });
});

/** The opening tag of the element with this id (React writes the attributes in its own order, so a pattern cannot rely on it). */
const tagOf = (html: string, id: string) => new RegExp(`<(?:select|input|textarea)[^>]*\\sid="${id}"[^>]*>`).exec(html)?.[0] ?? "";

describe("Edit user", () => {
  const html = renderToStaticMarkup(<EditUserDialog profile={profile({ autoFilledFields: ["position", "onboardDate"] })} onClose={noop} onSaved={noop} />);

  it("outlines in amber each field a default filled, and says so under it", () => {
    expect(html.match(new RegExp(DEFAULT_FIELD_NOTE.replace(/\./g, "\\."), "g"))).toHaveLength(2);
    expect(html).toContain("Filled by an upload default. Check it before saving.");
    expect(tagOf(html, "epos")).toContain("border-amber-400");
    expect(tagOf(html, "eod")).toContain("border-amber-400");
    expect(tagOf(html, "epos")).toContain('aria-describedby="epos-default"');
    expect(tagOf(html, "eod")).toContain('aria-describedby="eod-default"');
    expect(html).toContain('id="epos-default"');
    expect(html).toContain('id="eod-default"');
  });

  it("leaves the other fields alone", () => {
    expect(tagOf(html, "emode")).not.toBe(""); // the tag is found, so the checks below are about this field
    expect(tagOf(html, "emode")).not.toContain("border-amber-400");
    expect(tagOf(html, "emode")).not.toContain("aria-describedby");
    expect(html).not.toContain('id="emode-default"');
    expect(tagOf(html, "en")).not.toBe("");
    expect(tagOf(html, "en")).not.toContain("border-amber-400");
  });

  it("has no outline and no line for a user with no default", () => {
    for (const fields of [[], undefined]) {
      const clean = renderToStaticMarkup(<EditUserDialog profile={profile({ autoFilledFields: fields })} onClose={noop} onSaved={noop} />);
      expect(clean).not.toContain("Filled by an upload default");
      expect(clean).not.toContain("border-amber-400");
    }
  });

  it("marks all three fields for a user who got all three", () => {
    const all = renderToStaticMarkup(<EditUserDialog profile={profile({ autoFilledFields: ALL })} onClose={noop} onSaved={noop} />);
    expect(all.match(/Filled by an upload default\. Check it before saving\./g)).toHaveLength(3);
  });
});
