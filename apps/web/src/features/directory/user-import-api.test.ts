import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";

const request = vi.fn();
vi.mock("@/lib/api-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api-client")>()), request: (...args: unknown[]) => request(...args) }));

import { previewUserImport, saveUserImport } from "./api";
import { checkFile, saveRows } from "./user-import-flow";
import { draftOf, editCell, isRed, type ImportDraft } from "./user-import";

// All names, emails and IDs are made up.
const file = (name = "users.xlsx", bytes = 10) => new File([new Uint8Array(bytes)], name);
const PREVIEW = {
  columns: { matched: [], unknown: ["Favourite colour"], ignored: ["Duration (Days)"] },
  rows: [
    { rowNumber: 2, action: "create", errors: [], values: { userId: "BS1001", name: "Test User One", email: "test.one@example.com", position: "BACKEND", customPosition: null, attendanceMode: "ONLINE", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30", teams: [{ id: "team-alpha", name: "Team Alpha" }], expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, experience: null, notes: null } },
    { rowNumber: 3, action: "create", errors: [{ field: "name", message: "Name is required." }], values: { userId: "BS1002", name: null, email: "test.two@example.com", position: "QA", customPosition: null, attendanceMode: "PHYSICAL", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30", teams: [], expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, experience: null, notes: null } },
  ],
  summary: { total: 2, create: 2, update: 0, withErrors: 1 },
};
const rejection = (status: number, message: string, rows?: unknown) => {
  const error = new ApiError(message, status);
  if (rows !== undefined) error.rows = rows;
  return error;
};

describe("previewUserImport (the call)", () => {
  it("posts the file as multipart in the field 'file' and nothing else", async () => {
    request.mockResolvedValueOnce(PREVIEW);
    const chosen = file("users.xlsx");
    await expect(previewUserImport(chosen)).resolves.toEqual({ ok: true, data: PREVIEW });
    const [path, options] = request.mock.calls.at(-1)!;
    expect(path).toBe("/auth/accounts/imports/preview");
    expect(options.method).toBe("POST");
    expect(options.body).toBeUndefined();
    expect(options.form).toBeInstanceOf(FormData);
    expect([...options.form.keys()]).toEqual(["file"]);
    expect((options.form.get("file") as File).name).toBe("users.xlsx");
  });

  it("gives the API's own message on an error", async () => {
    request.mockRejectedValueOnce(rejection(400, "The file needs an Employee ID column."));
    expect(await previewUserImport(file())).toEqual({ ok: false, error: "The file needs an Employee ID column." });
    request.mockRejectedValueOnce(new ApiError("Cannot reach the server. Is the API running?", 0));
    expect(await previewUserImport(file())).toEqual({ ok: false, error: "Cannot reach the server. Is the API running?" });
  });
});

describe("saveUserImport (the call)", () => {
  const rows = [{ rowNumber: 2, userId: "BS1001", name: "Test User One" }];

  it("posts { rows } as JSON and asks to keep the rows of a 400", async () => {
    request.mockResolvedValueOnce({ created: 1, updated: 0, emailNotSent: [] });
    await expect(saveUserImport(rows)).resolves.toEqual({ ok: true, data: { created: 1, updated: 0, emailNotSent: [] } });
    expect(request).toHaveBeenLastCalledWith("/auth/accounts/imports", { method: "POST", body: { rows }, keepRows: true });
  });

  it("the rows of a 400 reach the caller, with the API's message", async () => {
    const refused = [{ rowNumber: 3, errors: [{ field: "email", message: "Enter a valid email address." }] }];
    request.mockRejectedValueOnce(rejection(400, "Some rows still have problems.", refused));
    expect(await saveUserImport(rows)).toEqual({ ok: false, error: "Some rows still have problems.", rows: refused });
  });

  it("a 409, a 400 with no rows and a network failure carry no rows, only the message", async () => {
    request.mockRejectedValueOnce(rejection(409, "Row 3: Email is already used by another account. The data changed while saving, so nothing was saved. Check the file again."));
    expect(await saveUserImport(rows)).toEqual({ ok: false, error: "Row 3: Email is already used by another account. The data changed while saving, so nothing was saved. Check the file again." });
    request.mockRejectedValueOnce(rejection(400, "rows must contain at least 1 elements"));
    expect(await saveUserImport(rows)).toEqual({ ok: false, error: "rows must contain at least 1 elements" });
    request.mockRejectedValueOnce(new ApiError("Cannot reach the server. Is the API running?", 0));
    expect(await saveUserImport(rows)).toEqual({ ok: false, error: "Cannot reach the server. Is the API running?" });
    request.mockRejectedValueOnce(new Error("boom"));
    expect(await saveUserImport(rows)).toEqual({ ok: false, error: "Something went wrong. Try again." });
  });

  it("rows of a 400 that do not have the expected shape are not trusted", async () => {
    request.mockRejectedValueOnce(rejection(400, "Some rows still have problems.", [{ nope: true }]));
    expect(await saveUserImport(rows)).toEqual({ ok: false, error: "Some rows still have problems." });
  });

  it("rows on an error that is not a 400 are not used", async () => {
    request.mockRejectedValueOnce(rejection(500, "The upload could not be saved. Nothing was saved.", [{ rowNumber: 2, errors: [] }]));
    expect(await saveUserImport(rows)).toEqual({ ok: false, error: "The upload could not be saved. Nothing was saved." });
  });
});

describe("choosing a file (what the dialog does with the answer)", () => {
  it("a file over 5 MB is refused before any call", async () => {
    request.mockClear();
    const stage = await checkFile(file("big.xlsx", 5 * 1024 * 1024 + 1));
    expect(stage).toEqual({ step: "choose", error: "The file is larger than 5 MB." });
    expect(request).not.toHaveBeenCalled();
  });

  it("a file that is not an .xlsx or .csv is refused before any call", async () => {
    request.mockClear();
    expect(await checkFile(file("users.pdf"))).toEqual({ step: "choose", error: "Upload an .xlsx or .csv file." });
    expect(request).not.toHaveBeenCalled();
  });

  it("a good preview goes to the check step with the summary, the columns and the rows", async () => {
    request.mockResolvedValueOnce(PREVIEW);
    const stage = await checkFile(file());
    expect(stage).toMatchObject({ step: "check", saving: false, notice: "" });
    if (stage.step !== "check") throw new Error("not the check step");
    expect(stage.draft.rows).toHaveLength(2);
    expect(stage.draft.columns).toEqual(PREVIEW.columns);
  });

  it("an error of the preview stays on the first step with the API's message", async () => {
    request.mockRejectedValueOnce(rejection(413, "The file is larger than 5 MB."));
    expect(await checkFile(file())).toEqual({ step: "choose", error: "The file is larger than 5 MB." });
  });
});

describe("saving the rows (what the dialog does with the answer)", () => {
  const checked = async (): Promise<ImportDraft> => {
    request.mockResolvedValueOnce(PREVIEW);
    const stage = await checkFile(file());
    if (stage.step !== "check") throw new Error("not the check step");
    return editCell(stage.draft, 3, "name", "Test User Two");
  };

  it("sends every row, the fixed one with its fix, the teams as IDs and no empty value", async () => {
    const draft = await checked();
    request.mockResolvedValueOnce({ created: 2, updated: 0, emailNotSent: [] });
    await saveRows(draft);
    const [, options] = request.mock.calls.at(-1)!;
    expect(options.body.rows).toEqual([
      { rowNumber: 2, userId: "BS1001", name: "Test User One", email: "test.one@example.com", position: "BACKEND", attendanceMode: "ONLINE", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30", teamIds: ["team-alpha"] },
      { rowNumber: 3, userId: "BS1002", name: "Test User Two", email: "test.two@example.com", position: "QA", attendanceMode: "PHYSICAL", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30" },
    ]);
  });

  it("a success is the result step with the counts and the users whose email was not sent", async () => {
    const draft = await checked();
    request.mockResolvedValueOnce({ created: 2, updated: 1, emailNotSent: [{ userId: "BS1002", name: "Test User Two" }] });
    expect(await saveRows(draft)).toEqual({ step: "result", created: 2, updated: 1, emailNotSent: [{ userId: "BS1002", name: "Test User Two" }] });
  });

  it("a 400 puts the errors back on their rows and says nothing was saved", async () => {
    const draft = await checked();
    request.mockRejectedValueOnce(rejection(400, "Some rows still have problems.", [{ rowNumber: 2, errors: [{ field: "email", message: "Email is already used by another account." }] }]));
    const stage = await saveRows(draft);
    expect(stage).toMatchObject({ step: "check", saving: false, notice: "Some rows still have problems. Nothing was saved." });
    if (stage.step !== "check") throw new Error("not the check step");
    expect(isRed(stage.draft.rows[0]!, "email")).toBe(true);
    expect(stage.draft.rows[1]!.errors).toEqual({});
    expect(stage.draft.rows[1]!.values.name).toBe("Test User Two"); // the PM's fix is kept
  });

  it("a 409 or any other error shows the API's message and asks for the file again", async () => {
    const draft = await checked();
    request.mockRejectedValueOnce(rejection(409, "Row 2: This ID is already used. The data changed while saving, so nothing was saved. Check the file again."));
    expect(await saveRows(draft)).toEqual({ step: "failed", message: "Row 2: This ID is already used. The data changed while saving, so nothing was saved. Check the file again." });
    request.mockRejectedValueOnce(new ApiError("Cannot reach the server. Is the API running?", 0));
    expect(await saveRows(draft)).toEqual({ step: "failed", message: "Cannot reach the server. Is the API running?" });
  });

  it("draftOf is what the flow builds from the preview", () => {
    expect(draftOf(PREVIEW as never).rows.map((r) => r.rowNumber)).toEqual([2, 3]);
  });
});
