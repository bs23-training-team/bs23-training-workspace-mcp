import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";

const request = vi.fn();
vi.mock("@/lib/api-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api-client")>()), request: (...args: unknown[]) => request(...args) }));

import { changeBilling, createTrainee, getCentralRndValues, listUsers, type TraineeInput } from "@/features/directory/api";
import {
  CENTRAL_RND_HEAD,
  centralRndFormOf,
  centralRndPart,
  centralRndRequest,
  DEFAULT_SORT,
  departureNote,
  departureProblem,
  EMPTY_CENTRAL_RND_FORM,
  nextSort,
  NO_DEPARTURE_HINT,
  shownDays,
  shownValue,
  sortLabel,
  textOrNull,
} from "@/features/directory/central-rnd";

describe("the columns of the Central R&D view", () => {
  it("are the ten columns of the PM's file, in order, with the file's names", () => {
    expect([...CENTRAL_RND_HEAD]).toEqual(["Employee ID", "Expertise", "Bill Type", "Non-Billed Date", "SBU", "Planned Status", "Duration (Days)", "Yrs of Experience", "Note", "Actions"]);
  });

  it("shows Duration (Days) as the number, or 'Not set' when the API has none", () => {
    expect(shownDays(0)).toBe("0");
    expect(shownDays(16)).toBe("16");
    expect(shownDays(null)).toBe("Not set");
  });
});

describe("sorting by clicking a heading", () => {
  it("goes ascending, then descending, then back to the normal order", () => {
    const first = nextSort(DEFAULT_SORT, "billType");
    expect(first).toEqual({ sort: "billType", dir: "asc" });
    const second = nextSort(first, "billType");
    expect(second).toEqual({ sort: "billType", dir: "desc" });
    expect(nextSort(second, "billType")).toEqual(DEFAULT_SORT);
    expect(DEFAULT_SORT).toEqual({ sort: "name", dir: "asc" });
  });

  it("starts at ascending when the other heading is clicked", () => {
    expect(nextSort({ sort: "billType", dir: "desc" }, "sbu")).toEqual({ sort: "sbu", dir: "asc" });
    expect(nextSort({ sort: "sbu", dir: "asc" }, "billType")).toEqual({ sort: "billType", dir: "asc" });
  });

  it("tells a screen reader the current order and what a click does", () => {
    expect(sortLabel(DEFAULT_SORT, "sbu", "SBU")).toBe("SBU, not sorted. Click to sort ascending.");
    expect(sortLabel({ sort: "sbu", dir: "asc" }, "sbu", "SBU")).toBe("SBU, sorted ascending. Click to sort descending.");
    expect(sortLabel({ sort: "sbu", dir: "desc" }, "sbu", "SBU")).toBe("SBU, sorted descending. Click to go back to the normal order.");
  });
});

describe("the values of a form", () => {
  it("an empty or spaces-only box is null; everything else is kept as written, trimmed", () => {
    expect(textOrNull("")).toBeNull();
    expect(textOrNull("   ")).toBeNull();
    expect(textOrNull("  Billed (part) ")).toBe("Billed (part)");
    expect(textOrNull("=SUM(A1)")).toBe("=SUM(A1)");
  });

  it("shows nothing as null in a box and null as 'Not set' on a screen", () => {
    expect(EMPTY_CENTRAL_RND_FORM).toEqual({ expertise: "", billType: "", nonBilledSince: "", sbu: "", plannedStatus: "", experience: "", notes: "" });
    expect(centralRndFormOf({ expertise: "Node.js", billType: null, nonBilledSince: "2026-12-01", sbu: "SBU 1", plannedStatus: null, experience: "3 years", notes: null })).toEqual({
      expertise: "Node.js",
      billType: "",
      nonBilledSince: "2026-12-01",
      sbu: "SBU 1",
      plannedStatus: "",
      experience: "3 years",
      notes: "",
    });
    expect(shownValue(null)).toBe("Not set");
    expect(shownValue("")).toBe("Not set");
    expect(shownValue("Billed")).toBe("Billed");
  });

  it("a request has all seven keys, so an emptied box clears the value", () => {
    expect(centralRndRequest({ ...EMPTY_CENTRAL_RND_FORM, expertise: " Node.js ", sbu: "  " })).toEqual({
      expertise: "Node.js",
      billType: null,
      nonBilledSince: null,
      sbu: null,
      plannedStatus: null,
      experience: null,
      notes: null,
    });
    // Duration (Days) is calculated by the API: a request never carries it, nor the old stored duration
    expect(centralRndRequest(EMPTY_CENTRAL_RND_FORM)).not.toHaveProperty("durationDays");
    expect(centralRndRequest(EMPTY_CENTRAL_RND_FORM)).not.toHaveProperty("duration");
  });

  it("is sent only while the Resources choice is Central RND", () => {
    const form = { ...EMPTY_CENTRAL_RND_FORM, expertise: "Node.js" };
    expect(centralRndPart("CENTRAL_RND", form)?.expertise).toBe("Node.js");
    for (const resource of ["TRAINEE", "INDUSTRIAL_ATTACHMENT", "SBU"]) expect(centralRndPart(resource, form)).toBeUndefined();
  });
});

describe("the departure date", () => {
  it("is optional for Central RND and needed for every other choice", () => {
    expect(departureProblem("CENTRAL_RND", "2026-01-01", "")).toBeNull();
    for (const resource of ["TRAINEE", "INDUSTRIAL_ATTACHMENT", "SBU"]) expect(departureProblem(resource, "2026-01-01", "")).toBe("Choose a departure date.");
  });

  it("must be after the onboarding date whenever it is given", () => {
    for (const resource of ["CENTRAL_RND", "TRAINEE"]) {
      expect(departureProblem(resource, "2026-01-01", "2026-01-01")).toBe("The departure date must be after the onboarding date.");
      expect(departureProblem(resource, "2026-01-01", "2026-01-02")).toBeNull();
    }
  });

  it("says that a user with no departure date is never archived, for Central RND only", () => {
    expect(NO_DEPARTURE_HINT).toContain("never archived automatically");
    expect(departureNote("CENTRAL_RND", "", "base")).toBe(NO_DEPARTURE_HINT);
    expect(departureNote("CENTRAL_RND", "2027-01-01", "base")).toBe(`base ${NO_DEPARTURE_HINT}`);
    expect(departureNote("TRAINEE", "", "base")).toBe("base");
    expect(departureNote("SBU", "2027-01-01", "base")).toBe("base");
  });
});

describe("the calls", () => {
  const input: TraineeInput = {
    traineeId: "bs23901",
    name: " Rana ",
    email: " rana@example.com ",
    tempPassword: "Temp-Pass-123",
    position: "BACKEND",
    attendanceMode: "PHYSICAL",
    resource: "CENTRAL_RND",
    onboardDate: "2026-12-01",
    periodEnd: "",
    teamIds: [],
  };

  it("change billing PATCHes the billing route with both keys and answers the profile", async () => {
    request.mockResolvedValueOnce({ userId: "BS23002", billType: "Billed" });
    const r = await changeBilling("BS23002", { billType: "Billed", nonBilledSince: null });
    expect(request).toHaveBeenLastCalledWith("/directory/users/BS23002/billing", { method: "PATCH", body: { billType: "Billed", nonBilledSince: null } });
    expect(r).toEqual({ ok: true, data: { userId: "BS23002", billType: "Billed" } });
  });

  it("change billing encodes the id and gives the API's own message", async () => {
    request.mockRejectedValueOnce(new ApiError("User not found.", 404));
    expect(await changeBilling("BS 1/2", { billType: null, nonBilledSince: null })).toEqual({ ok: false, error: "User not found." });
    expect(request).toHaveBeenLastCalledWith("/directory/users/BS%201%2F2/billing", { method: "PATCH", body: { billType: null, nonBilledSince: null } });
  });

  it("reads the values of the two filters from the PM-only route", async () => {
    request.mockResolvedValueOnce({ billTypes: ["Billed", "Non-billed"], sbus: ["SBU 1"] });
    expect(await getCentralRndValues()).toEqual({ ok: true, data: { billTypes: ["Billed", "Non-billed"], sbus: ["SBU 1"] } });
    expect(request).toHaveBeenLastCalledWith("/directory/users/central-rnd-values");
  });

  it("the list sends the new filters and the order, and leaves empty ones out", async () => {
    request.mockResolvedValueOnce({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 });
    await listUsers({ resource: "CENTRAL_RND", billType: "Non-billed", sbu: "", sort: "sbu", dir: "desc", page: 2, pageSize: 20 });
    expect(request).toHaveBeenLastCalledWith("/directory/users?resource=CENTRAL_RND&billType=Non-billed&sort=sbu&dir=desc&page=2&pageSize=20");
  });

  it("Add user sends the details and no departure date for a Central R&D user who has none", async () => {
    request.mockResolvedValueOnce({ userId: "BS23901", name: "Rana", email: "rana@example.com", emailSent: false });
    await createTrainee({ ...input, centralRnd: centralRndRequest({ ...EMPTY_CENTRAL_RND_FORM, expertise: "Node.js", sbu: "SBU 2" }) });
    const [path, options] = request.mock.calls.at(-1) as [string, { body: Record<string, unknown> }];
    expect(path).toBe("/auth/accounts/trainees");
    expect(options.body).toMatchObject({ userId: "BS23901", resource: "CENTRAL_RND", expertise: "Node.js", sbu: "SBU 2", billType: null, notes: null });
    expect(options.body).not.toHaveProperty("departureDate");
  });

  it("Add user sends the departure date when there is one, and no details for another type", async () => {
    request.mockResolvedValueOnce({ userId: "BS23901", name: "Rana", email: "rana@example.com", emailSent: false });
    await createTrainee({ ...input, resource: "TRAINEE", periodEnd: "2027-03-01" });
    const [, options] = request.mock.calls.at(-1) as [string, { body: Record<string, unknown> }];
    expect(options.body).toMatchObject({ resource: "TRAINEE", departureDate: "2027-03-01" });
    for (const key of ["expertise", "billType", "nonBilledSince", "sbu", "plannedStatus", "durationDays", "duration", "experience", "notes"]) expect(options.body).not.toHaveProperty(key);
  });
});
