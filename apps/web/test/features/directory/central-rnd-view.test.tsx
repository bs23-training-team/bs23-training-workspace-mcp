import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { UserListItem, UserProfileResponse } from "@bs23/contracts";

// Dialogs draw into document.body through a portal. These tests render them in place, with no browser, by giving the portal
// a stand-in `document` and rendering the children where they are.
vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), createPortal: (children: unknown) => children }));
vi.stubGlobal("document", { body: {} });

import { BillingBody } from "@/features/directory/components/billing-dialog";
import { CentralRndCard } from "@/features/directory/components/central-rnd-card";
import { CentralRndSection } from "@/features/directory/components/central-rnd-fields";
import { EditUserDialog } from "@/features/directory/components/edit-user-dialog";
import { RowActionItems } from "@/features/directory/components/row-actions-menu";
import { newUserProblem, TraineeFormDialog } from "@/features/directory/components/trainee-form";
import { UsersTable } from "@/features/directory/components/users-table";
import { DEFAULT_SORT, EMPTY_CENTRAL_RND_FORM } from "@/features/directory/central-rnd";

const noop = () => undefined;
// the seven boxes of a form, named as the PM's file names them; Duration (Days) is calculated, so it is never a box
const LABELS = ["Expertise", "Bill Type", "Non-Billed Date", "SBU", "Planned Status", "Yrs of Experience", "Note"];
const NOT_A_BOX = ["Duration (Days)", "Duration"];

function listItem(overrides: Partial<UserListItem> = {}): UserListItem {
  return {
    userId: "BS23002",
    name: "Demo Central RND",
    email: "central@example.com",
    photoPath: null,
    position: "BACKEND",
    resource: "CENTRAL_RND",
    skills: ["Node.js"],
    onboardDate: "2026-01-05",
    departureDate: null,
    latestFeedback: null,
    managedByYou: true,
    expertise: "Node.js, SQL",
    billType: "Billed",
    nonBilledSince: "2026-12-01",
    sbu: "SBU 1",
    plannedStatus: "Continues on the portal",
    durationDays: 16,
    experience: "3 years",
    notes: "Works on the billing service",
    ...overrides,
  };
}

const table = (central: boolean, rows: UserListItem[] = [listItem()], sort = DEFAULT_SORT) =>
  renderToStaticMarkup(<UsersTable rows={rows} central={central} loading={false} sort={sort} onSort={noop} progressOf={() => ({ kind: "loading" })} onAction={noop} />);

describe("the All Users table", () => {
  it("has no Central R&D column unless the Resources filter is Central RND", () => {
    const html = table(false);
    for (const heading of ["Employee ID", ...LABELS, "Duration (Days)", "Actions"]) expect(html).not.toContain(`>${heading}<`);
    expect(html).not.toContain("Works on the billing service");
    expect(html).not.toContain("Actions for");
    // the normal columns are still there
    for (const heading of ["Users", "Position", "Skills", "Resources", "Onboarded", "Departure date", "Tenure", "Latest feedback"]) expect(html).toContain(`>${heading}<`);
  });

  it("adds Employee ID, Expertise, Bill Type, Non-Billed Date, SBU, Planned Status, Duration (Days), Yrs of Experience, Note and Actions for Central RND", () => {
    const html = table(true);
    const head = html.slice(html.indexOf("<thead"), html.indexOf("</thead>"));
    const order = ["Latest feedback", "Employee ID", "Expertise", "Bill Type", "Non-Billed Date", "SBU", "Planned Status", "Duration (Days)", "Yrs of Experience", "Note", "Actions"].map((h) => head.indexOf(h));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const value of ["Node.js, SQL", "Billed", "1 Dec 2026", "SBU 1", "Continues on the portal", "3 years", "Works on the billing service"]) expect(html).toContain(value);
    expect(html).toContain('aria-label="Actions for Demo Central RND"');
  });

  it("puts the cells in the order of the headings, with the calculated Duration (Days) after Planned Status", () => {
    const html = table(true);
    const row = html.slice(html.indexOf("<tbody"));
    const order = ["Node.js, SQL", "Billed", "1 Dec 2026", "SBU 1", "Continues on the portal", ">16<", "3 years", "Works on the billing service"].map((v) => row.indexOf(v, row.indexOf("BS23002</td>")));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("shows Duration (Days) as the number: 0 on the day itself, 16, and Not set when the API has none", () => {
    expect(table(true, [listItem({ durationDays: 0 })])).toMatch(/<td[^>]*>0<\/td>/);
    expect(table(true, [listItem({ durationDays: 16 })])).toMatch(/<td[^>]*>16<\/td>/);
    const none = table(true, [listItem({ nonBilledSince: null, durationDays: null, departureDate: "2027-01-01" })]);
    expect(none).toContain('<span class="text-muted">Not set</span>');
    expect(none).not.toContain("null");
  });

  it("only Bill Type and SBU can be sorted, and the heading says the current order", () => {
    const sortable = (html: string) => [...html.matchAll(/<button type="button"[^>]*aria-label="([^"]*Click to[^"]*)"/g)].map((m) => m[1]);
    expect(sortable(table(true))).toEqual(["Bill Type, not sorted. Click to sort ascending.", "SBU, not sorted. Click to sort ascending."]);
    expect(sortable(table(true, [listItem()], { sort: "billType", dir: "desc" }))).toEqual(["Bill Type, sorted descending. Click to go back to the normal order.", "SBU, not sorted. Click to sort ascending."]);
    expect(sortable(table(false))).toEqual([]);
  });

  it("keeps a long Expertise or Notes on two lines and puts the whole text in the tooltip", () => {
    const long = "A very long note ".repeat(40).trim();
    const html = table(true, [listItem({ notes: long, expertise: long })]);
    expect(html.split(`title="${long}"`).length - 1).toBe(2);
    expect(html.split('class="line-clamp-2 text-xs"').length - 1).toBeGreaterThanOrEqual(2);
  });

  it("shows 'Not set' for a value nobody has set, in each of the eight Central R&D value cells", () => {
    // a departure date is given, so every "Not set" left in the row is a Central R&D cell
    const empty = listItem({ departureDate: "2027-01-01", expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, durationDays: null, experience: null, notes: null });
    const html = table(true, [empty]);
    expect(html.split('<span class="text-muted">Not set</span>').length - 1).toBe(8);
    expect(html).not.toContain("null");
  });

  it("draws one Actions button for each row", () => {
    const html = table(true, [listItem(), listItem({ userId: "BS23005", name: "Demo Central RND Two" })]);
    expect(html.split('aria-label="Actions for ').length - 1).toBe(2);
  });
});

describe("the Actions menu", () => {
  const items = (canChange: boolean) => renderToStaticMarkup(<RowActionItems userId="BS23002" canChange={canChange} onPick={noop} />);

  it("offers View profile, Edit, Archive and Change billing", () => {
    const html = items(true);
    expect(html).toContain('role="menu"');
    expect(html).toContain('href="/pm/trainees/BS23002"');
    for (const label of ["View profile", "Edit", "Archive", "Change billing"]) expect(html).toContain(`>${label}<`);
    expect(html.split('role="menuitem"').length - 1).toBe(4);
  });

  it("offers only View profile for a user the PM does not manage", () => {
    const html = items(false);
    expect(html).toContain(">View profile<");
    for (const label of ["Edit", "Archive", "Change billing"]) expect(html).not.toContain(`>${label}<`);
  });
});

describe("the billing dialog", () => {
  const body = (form = { billType: "Non-billed", nonBilledSince: "2026-12-01" }, error = "") => renderToStaticMarkup(<BillingBody name="Demo Central RND" form={form} error={error} onChange={noop} />);

  it("has two boxes only: Bill Type and Non-Billed Date, filled with the current values", () => {
    const html = body();
    expect(html).toContain("Change the billing of Demo Central RND.");
    expect(html).toContain('value="Non-billed"');
    expect(html).toContain('value="2026-12-01"');
    expect(html).toContain('type="date"');
    expect(html.split("<input").length - 1).toBe(2);
    expect(html).toContain(">Bill Type</label>");
    expect(html).toContain(">Non-Billed Date</label>");
    for (const other of ["Expertise", "SBU", "Planned Status", "Yrs of Experience", "Departure"]) expect(html).not.toContain(other);
    expect(html).not.toContain(">Note</label>");
    expect(html).not.toContain("Duration (Days)</label>");
  });

  it("limits Bill Type to 100 characters, like the API", () => {
    expect(body()).toContain('maxLength="100"');
  });

  it("shows the message of the API as an alert", () => {
    const html = body(undefined, "User not found.");
    expect(html).toContain("User not found.");
    expect(html).toContain("bg-red-50");
    expect(body()).not.toContain("bg-red-50");
  });
});

describe("the forms of Add user and Edit user", () => {
  const section = (resource: string) => renderToStaticMarkup(<CentralRndSection resource={resource} form={EMPTY_CENTRAL_RND_FORM} onChange={noop} idPrefix="t" />);

  it("show the seven fields for Central RND only", () => {
    const html = section("CENTRAL_RND");
    expect(html).toContain("Central R&amp;D details");
    for (const label of LABELS) expect(html).toContain(`>${label}</label>`);
    for (const label of NOT_A_BOX) expect(html).not.toContain(`>${label}</label>`);
    expect(html.split("<input").length - 1).toBe(6);
    expect(html.split("<textarea").length - 1).toBe(1);
    expect(html).not.toContain(" *");
    for (const resource of ["TRAINEE", "INDUSTRIAL_ATTACHMENT", "SBU"]) expect(section(resource)).toBe("");
  });

  it("use the same limits as the API", () => {
    const html = section("CENTRAL_RND");
    expect(html).toContain('id="t-expertise" maxLength="200"');
    expect(html).toContain('id="t-billType" maxLength="100"');
    expect(html).toContain('id="t-sbu" maxLength="100"');
    expect(html).toContain('id="t-plannedStatus" maxLength="100"');
    expect(html).not.toContain('id="t-duration"');
    expect(html).toContain('id="t-experience" maxLength="100"');
    expect(html).toContain('maxLength="2000"');
  });

  const profile = (overrides: Partial<UserProfileResponse> = {}): UserProfileResponse =>
    ({
      userId: "BS23002",
      name: "Demo Central RND",
      email: "central@example.com",
      photoPath: null,
      position: "BACKEND",
      resource: "CENTRAL_RND",
      attendanceMode: "PHYSICAL",
      onboardDate: "2026-01-05",
      departureDate: null,
      archivedAt: null,
      teams: [],
      skills: [],
      feedback: [],
      managedByMe: true,
      managedByYou: true,
      expertise: "Node.js, SQL",
      billType: "Billed",
      nonBilledSince: null,
      sbu: "SBU 1",
      plannedStatus: "Continues on the portal",
      durationDays: null,
      experience: null,
      notes: null,
      ...overrides,
    }) as unknown as UserProfileResponse;

  it("Edit user shows the fields with the saved values for a Central R&D user, and a departure date that is optional", () => {
    const html = renderToStaticMarkup(<EditUserDialog profile={profile()} onClose={noop} onSaved={noop} />);
    for (const label of LABELS) expect(html).toContain(`>${label}</label>`);
    expect(html).toContain('value="Node.js, SQL"');
    expect(html).toContain('value="SBU 1"');
    expect(html).toContain('value="Continues on the portal"');
    for (const label of NOT_A_BOX) expect(html).not.toContain(`>${label}</label>`);
    expect(html).toContain("never archived automatically");
    expect(html).toMatch(/<label for="eper"[^>]*>Departure date<\/label>/);
  });

  it("Edit user shows no Central R&D field for another type, and the departure date stays required", () => {
    const html = renderToStaticMarkup(<EditUserDialog profile={profile({ resource: "TRAINEE", departureDate: "2027-06-01" })} onClose={noop} onSaved={noop} />);
    for (const label of [...LABELS, ...NOT_A_BOX]) expect(html).not.toContain(`>${label}</label>`);
    expect(html).not.toContain("Central R&amp;D details");
    expect(html).not.toContain("never archived automatically");
    expect(html).toMatch(/<label for="eper"[^>]*>Departure date<span class="text-red-600"> \*<\/span><\/label>/);
  });

  it("Add user starts as a Trainee: no Central R&D field and a required departure date", () => {
    const html = renderToStaticMarkup(<TraineeFormDialog open onClose={noop} onSaved={noop} />);
    expect(html).toContain("Add user");
    expect(html).not.toContain("Central R&amp;D details");
    for (const label of ["Expertise", "Bill Type", "Non-Billed Date", "Planned Status"]) expect(html).not.toContain(`>${label}</label>`);
    expect(html).toMatch(/<label for="tper"[^>]*>Departure date<span class="text-red-600"> \*<\/span><\/label>/);
  });

  it("Add user asks for a departure date from every user but a Central R&D user", () => {
    const base = { traineeId: "BS2390", name: "Rana", email: "rana@example.com", tempPassword: "Temp-Pass-123", position: "BACKEND" as const, attendanceMode: "PHYSICAL" as const, onboardDate: "2026-12-01", periodEnd: "", teamIds: [] };
    expect(newUserProblem({ ...base, resource: "CENTRAL_RND" })).toBeNull();
    expect(newUserProblem({ ...base, resource: "TRAINEE" })).toBe("Choose a departure date.");
    expect(newUserProblem({ ...base, resource: "SBU" })).toBe("Choose a departure date.");
    expect(newUserProblem({ ...base, resource: "CENTRAL_RND", periodEnd: "2026-12-01" })).toBe("The departure date must be after the onboarding date.");
  });
});

describe("the Central R&D details card of a profile", () => {
  const details = { expertise: "Node.js", billType: "Non-billed", nonBilledSince: "2026-12-01", sbu: "SBU 2", plannedStatus: "Next back-end project", durationDays: 16, experience: "3y", notes: "Line one\nLine two" };
  const nothing = { expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, durationDays: null, experience: null, notes: null };

  it("shows the seven values as written, and the calculated Duration (Days)", () => {
    const html = renderToStaticMarkup(<CentralRndCard details={details} />);
    expect(html).toContain("Central R&amp;D details");
    for (const label of [...LABELS, "Duration (Days)"]) expect(html).toContain(`>${label}<`);
    for (const value of ["Node.js", "Non-billed", "1 Dec 2026", "SBU 2", "Next back-end project", ">16<", "3y", "Line one\nLine two"]) expect(html).toContain(value);
    expect(html).not.toContain("Not set");
  });

  it("shows 'Not set' for every value nobody has filled in, and for Duration (Days) when there is none", () => {
    const html = renderToStaticMarkup(<CentralRndCard details={nothing} description="Read-only" />);
    expect(html.split("Not set").length - 1).toBe(8);
    expect(html).toContain("Read-only");
  });

  it("has no button or form: it is read-only", () => {
    const html = renderToStaticMarkup(<CentralRndCard details={{ ...nothing, expertise: "x" }} />);
    for (const tag of ["<button", "<input", "<textarea", "<form"]) expect(html).not.toContain(tag);
  });
});
