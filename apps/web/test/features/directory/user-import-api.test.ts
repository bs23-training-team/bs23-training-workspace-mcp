import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";

const request = vi.fn();
vi.mock("@/lib/api-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api-client")>()), request: (...args: unknown[]) => request(...args) }));

import { previewUserImport, saveUserImport } from "@/features/directory/api";
import { checkFile, saveRows } from "@/features/directory/user-import-flow";
import { draftOf, editCell, isRed, setAllDecisions, setArchiveNote, setDecision, setMissingChoice, type ImportDraft } from "@/features/directory/user-import";

// All names, emails and IDs are made up.
const file = (name = "users.xlsx", bytes = 10) => new File([new Uint8Array(bytes)], name);
const PREVIEW = {
  columns: { matched: [], unknown: ["Favourite colour"], ignored: ["Duration (Days)"] },
  rows: [
    { rowNumber: 2, action: "create", errors: [], warnings: [], autoFilled: [], values: { userId: "BS1001", name: "Test User One", email: "test.one@example.com", position: "BACKEND", customPosition: null, attendanceMode: "ONLINE", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30", teams: [{ id: "team-alpha", name: "Team Alpha" }], expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, experience: null, notes: null } },
    { rowNumber: 3, action: "create", errors: [{ field: "name", message: "Name is required." }], warnings: [], autoFilled: [], values: { userId: "BS1002", name: null, email: "test.two@example.com", position: "QA", customPosition: null, attendanceMode: "PHYSICAL", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30", teams: [], expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, experience: null, notes: null } },
    { rowNumber: 4, action: "skip", errors: [], warnings: [{ field: "userId", message: "Employee ID is missing. This row is skipped." }], autoFilled: [], values: { userId: null, name: "Test Nobody", email: null, position: null, customPosition: null, attendanceMode: null, resource: null, onboardDate: null, departureDate: null, teams: [], expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, experience: null, notes: null } },
  ],
  summary: { total: 3, create: 2, update: 0, withErrors: 1, skip: 1 },
  missing: [
    { userId: "BS3001", name: "Test Missing One", email: "test.missing1@example.com", billType: null, sbu: null, nonBilledSince: null },
    { userId: "BS3002", name: "Test Missing Two", email: "test.missing2@example.com", billType: "Billed", sbu: "SBU 1", nonBilledSince: "2026-11-01" },
  ],
};
const rejection = (status: number, message: string, rows?: unknown, code?: string) => {
  const error = new ApiError(message, status, code);
  if (rows !== undefined) error.rows = rows;
  return error;
};

describe("previewUserImport (the call)", () => {
  it("posts the file and the user type as multipart, and nothing else", async () => {
    request.mockResolvedValueOnce(PREVIEW);
    const chosen = file("users.xlsx");
    await expect(previewUserImport(chosen, "CENTRAL_RND")).resolves.toEqual({ ok: true, data: PREVIEW });
    const [path, options] = request.mock.calls.at(-1)!;
    expect(path).toBe("/auth/accounts/imports/preview");
    expect(options.method).toBe("POST");
    expect(options.body).toBeUndefined();
    expect(options.form).toBeInstanceOf(FormData);
    expect([...options.form.keys()].sort()).toEqual(["file", "userType"]);
    expect(options.form.get("userType")).toBe("CENTRAL_RND");
    expect((options.form.get("file") as File).name).toBe("users.xlsx");
  });

  it("sends each of the four user types as the API names it", async () => {
    for (const type of ["CENTRAL_RND", "TRAINEE", "INDUSTRIAL_ATTACHMENT", "SBU"] as const) {
      request.mockResolvedValueOnce(PREVIEW);
      await previewUserImport(file(), type);
      expect(request.mock.calls.at(-1)![1].form.get("userType")).toBe(type);
    }
  });

  it("gives the API's own message on an error", async () => {
    request.mockRejectedValueOnce(rejection(400, "The file needs an Employee ID column."));
    expect(await previewUserImport(file(), "TRAINEE")).toEqual({ ok: false, error: "The file needs an Employee ID column." });
    request.mockRejectedValueOnce(new ApiError("Cannot reach the server. Is the API running?", 0));
    expect(await previewUserImport(file(), "TRAINEE")).toEqual({ ok: false, error: "Cannot reach the server. Is the API running?" });
  });
});

describe("saveUserImport (the call)", () => {
  const body = { rows: [{ rowNumber: 2, userId: "BS1001", decision: "add" as const, name: "Test User One" }], userType: "TRAINEE" as const };
  const saved = { created: 1, updated: 0, skipped: 0, archived: 0, emailNotSent: [] };

  it("posts the body as JSON and asks to keep the rows of a 400", async () => {
    request.mockResolvedValueOnce(saved);
    await expect(saveUserImport(body)).resolves.toEqual({ ok: true, data: saved });
    expect(request).toHaveBeenLastCalledWith("/auth/accounts/imports", { method: "POST", body, keepRows: true });
  });

  it("the rows of a 400 reach the caller, with the API's message and the status", async () => {
    const refused = [{ rowNumber: 3, errors: [{ field: "email", message: "Enter a valid email address." }] }];
    request.mockRejectedValueOnce(rejection(400, "Some rows still have problems.", refused));
    expect(await saveUserImport(body)).toEqual({ ok: false, error: "Some rows still have problems.", status: 400, rows: refused });
  });

  it("a 409, a 400 with no rows and a network failure carry the status and the message, no rows", async () => {
    request.mockRejectedValueOnce(rejection(409, "Row 3: Email is already used by another account. The data changed while saving, so nothing was saved. Check the file again."));
    expect(await saveUserImport(body)).toEqual({ ok: false, error: "Row 3: Email is already used by another account. The data changed while saving, so nothing was saved. Check the file again.", status: 409 });
    request.mockRejectedValueOnce(rejection(400, "rows must contain at least 1 elements"));
    expect(await saveUserImport(body)).toEqual({ ok: false, error: "rows must contain at least 1 elements", status: 400 });
    request.mockRejectedValueOnce(new ApiError("Cannot reach the server. Is the API running?", 0));
    expect(await saveUserImport(body)).toEqual({ ok: false, error: "Cannot reach the server. Is the API running?", status: 0 });
    request.mockRejectedValueOnce(new Error("boom"));
    expect(await saveUserImport(body)).toEqual({ ok: false, error: "Something went wrong. Try again." });
  });

  it("the code of an archive-target 400 reaches the caller next to the message and the status, and no code is invented for other errors", async () => {
    request.mockRejectedValueOnce(rejection(400, "BS3001 is in the file, so it cannot be archived.", undefined, "IMPORT_ARCHIVE_TARGET"));
    const refused = await saveUserImport(body);
    expect(refused).toEqual({ ok: false, error: "BS3001 is in the file, so it cannot be archived.", status: 400, code: "IMPORT_ARCHIVE_TARGET" });
    request.mockRejectedValueOnce(rejection(409, "The data changed while saving.", undefined, "SOME_OTHER_CODE"));
    expect(await saveUserImport(body)).toEqual({ ok: false, error: "The data changed while saving.", status: 409, code: "SOME_OTHER_CODE" });
    request.mockRejectedValueOnce(rejection(400, "Choose a reason."));
    expect(await saveUserImport(body)).not.toHaveProperty("code");
  });

  it("rows of a 400 that do not have the expected shape are not trusted", async () => {
    request.mockRejectedValueOnce(rejection(400, "Some rows still have problems.", [{ nope: true }]));
    expect(await saveUserImport(body)).toEqual({ ok: false, error: "Some rows still have problems.", status: 400 });
  });

  it("rows on an error that is not a 400 are not used", async () => {
    request.mockRejectedValueOnce(rejection(500, "The upload could not be saved. Nothing was saved.", [{ rowNumber: 2, errors: [] }]));
    expect(await saveUserImport(body)).toEqual({ ok: false, error: "The upload could not be saved. Nothing was saved.", status: 500 });
  });
});

describe("choosing a file (what the dialog does with the answer)", () => {
  it("a file over 5 MB is refused before any call", async () => {
    request.mockClear();
    expect(await checkFile(file("big.xlsx", 5 * 1024 * 1024 + 1), "TRAINEE")).toEqual({ step: "choose", error: "The file is larger than 5 MB." });
    expect(request).not.toHaveBeenCalled();
  });

  it("a file that is not an .xlsx or .csv is refused before any call", async () => {
    request.mockClear();
    expect(await checkFile(file("users.pdf"), "TRAINEE")).toEqual({ step: "choose", error: "Upload an .xlsx or .csv file." });
    expect(request).not.toHaveBeenCalled();
  });

  it("a good preview goes to the check step with the rows, the missing users and the user type that was sent", async () => {
    request.mockResolvedValueOnce(PREVIEW);
    const stage = await checkFile(file(), "CENTRAL_RND");
    expect(stage).toMatchObject({ step: "check", saving: false, notice: "" });
    if (stage.step !== "check") throw new Error("not the check step");
    expect(request.mock.calls.at(-1)![1].form.get("userType")).toBe("CENTRAL_RND");
    expect(stage.draft.rows).toHaveLength(3);
    expect(stage.draft.rows.map((r) => r.action)).toEqual(["create", "create", "skip"]);
    expect(stage.draft.missing.map((u) => [u.userId, u.choice])).toEqual([["BS3001", "keep"], ["BS3002", "keep"]]);
    expect(stage.draft.userType).toBe("CENTRAL_RND");
    expect(stage.draft.columns).toEqual(PREVIEW.columns);
  });

  it("an error of the preview stays on the first step with the API's message", async () => {
    request.mockRejectedValueOnce(rejection(413, "The file is larger than 5 MB."));
    expect(await checkFile(file(), "TRAINEE")).toEqual({ step: "choose", error: "The file is larger than 5 MB." });
  });
});

describe("saving (what the dialog does with the answer)", () => {
  const checked = async (): Promise<ImportDraft> => {
    request.mockResolvedValueOnce(PREVIEW);
    const stage = await checkFile(file(), "TRAINEE");
    if (stage.step !== "check") throw new Error("not the check step");
    return editCell(stage.draft, 3, "name", "Test User Two");
  };
  const savedAnswer = { created: 2, updated: 0, skipped: 1, archived: 0, emailNotSent: [] };

  it("sends the user type with every row, each new user with its decision, and no archive when nobody is chosen", async () => {
    const draft = await checked();
    request.mockResolvedValueOnce(savedAnswer);
    await saveRows(draft);
    const [path, options] = request.mock.calls.at(-1)!;
    expect(path).toBe("/auth/accounts/imports");
    expect(options.body.userType).toBe("TRAINEE");
    expect(options.body).not.toHaveProperty("archive");
    expect(options.body.rows).toEqual([
      { rowNumber: 2, userId: "BS1001", decision: "add", name: "Test User One", email: "test.one@example.com", position: "BACKEND", attendanceMode: "ONLINE", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30", teamIds: ["team-alpha"] },
      { rowNumber: 3, userId: "BS1002", decision: "add", name: "Test User Two", email: "test.two@example.com", position: "QA", attendanceMode: "PHYSICAL", resource: "TRAINEE", onboardDate: "2026-12-01", departureDate: "2027-06-30" },
      { rowNumber: 4, userId: "", name: "Test Nobody" },
    ]);
  });

  it("sends a skipped new user as a skip, and the chosen users with the reason and the note as the archive", async () => {
    let draft = setDecision(await checked(), 3, "skip");
    draft = setArchiveNote(setMissingChoice(draft, "BS3002", "archive"), "Not in the Trainee file uploaded on 30/12/2026.");
    request.mockResolvedValueOnce({ created: 1, updated: 0, skipped: 2, archived: 1, emailNotSent: [] });
    await saveRows(draft);
    const body = request.mock.calls.at(-1)![1].body;
    expect(body.rows[1]).toEqual({ rowNumber: 3, userId: "BS1002", decision: "skip" });
    expect(body.archive).toEqual({ userIds: ["BS3002"], reason: "COMPLETED_TRAINING", note: "Not in the Trainee file uploaded on 30/12/2026." });
  });

  it("a success is the result step with the four counts and the users whose email was not sent", async () => {
    const draft = await checked();
    request.mockResolvedValueOnce({ created: 2, updated: 1, skipped: 3, archived: 4, emailNotSent: [{ userId: "BS1002", name: "Test User Two" }] });
    expect(await saveRows(draft)).toEqual({ step: "result", created: 2, updated: 1, skipped: 3, archived: 4, emailNotSent: [{ userId: "BS1002", name: "Test User Two" }] });
  });

  it("an answer without skipped and archived counts shows them as 0", async () => {
    const draft = await checked();
    request.mockResolvedValueOnce({ created: 2, updated: 1, emailNotSent: [] });
    expect(await saveRows(draft)).toEqual({ step: "result", created: 2, updated: 1, skipped: 0, archived: 0, emailNotSent: [] });
  });

  it("a 400 with rows puts the errors back on their rows and says nothing was saved", async () => {
    const draft = await checked();
    request.mockRejectedValueOnce(rejection(400, "Some rows still have problems.", [{ rowNumber: 2, errors: [{ field: "email", message: "Email is already used by another account." }] }]));
    const stage = await saveRows(draft);
    expect(stage).toMatchObject({ step: "check", saving: false, notice: "Some rows still have problems. Nothing was saved." });
    if (stage.step !== "check") throw new Error("not the check step");
    expect(isRed(stage.draft.rows[0]!, "email")).toBe(true);
    expect(stage.draft.rows[1]!.errors).toEqual({});
    expect(stage.draft.rows[1]!.values.name).toBe("Test User Two"); // the PM's fix is kept
    expect(stage.draft.archiveError).toBe("");
  });

  it("a 400 about an archive target keeps the check step, with its message for the section 'Not in this file'", async () => {
    const draft = setMissingChoice(await checked(), "BS3001", "archive");
    request.mockRejectedValueOnce(rejection(400, "BS3001 is in the file, so it cannot be archived.", undefined, "IMPORT_ARCHIVE_TARGET"));
    const stage = await saveRows(draft);
    expect(stage).toMatchObject({ step: "check", saving: false, notice: "" });
    if (stage.step !== "check") throw new Error("not the check step");
    expect(stage.draft.archiveError).toBe("BS3001 is in the file, so it cannot be archived.");
    expect(stage.draft.rows[1]!.values.name).toBe("Test User Two");
    expect(stage.draft.missing.find((u) => u.userId === "BS3001")!.choice).toBe("archive");
  });

  it("a 400 without rows and without the archive-target code is a failure, whatever its words say", async () => {
    const withArchive = setMissingChoice(await checked(), "BS3001", "archive");
    request.mockRejectedValueOnce(rejection(400, "rows must contain at least 1 elements"));
    expect(await saveRows(withArchive)).toEqual({ step: "failed", message: "rows must contain at least 1 elements" });
    // The words of an archive message are not enough: only the code of the API says "an archive target was refused".
    request.mockRejectedValueOnce(rejection(400, "Choose a reason."));
    expect(await saveRows(withArchive)).toEqual({ step: "failed", message: "Choose a reason." });
    request.mockRejectedValueOnce(rejection(400, "BS3001 is in the file, so it cannot be archived."));
    expect(await saveRows(withArchive)).toEqual({ step: "failed", message: "BS3001 is in the file, so it cannot be archived." });
    const keep = await checked();
    request.mockRejectedValueOnce(rejection(400, "Choose a reason."));
    expect(await saveRows(keep)).toEqual({ step: "failed", message: "Choose a reason." });
  });

  it("the archive-target code is read as it is, also when the PM chose nobody to archive", async () => {
    const keep = await checked();
    request.mockRejectedValueOnce(rejection(400, "BS3001 is in the file, so it cannot be archived.", undefined, "IMPORT_ARCHIVE_TARGET"));
    const stage = await saveRows(keep);
    expect(stage).toMatchObject({ step: "check" });
  });

  it("a 409 or any other error shows the API's message and asks for the file again", async () => {
    const draft = await checked();
    request.mockRejectedValueOnce(rejection(409, "Row 2: This ID is already used. The data changed while saving, so nothing was saved. Check the file again."));
    expect(await saveRows(draft)).toEqual({ step: "failed", message: "Row 2: This ID is already used. The data changed while saving, so nothing was saved. Check the file again." });
    request.mockRejectedValueOnce(new ApiError("Cannot reach the server. Is the API running?", 0));
    expect(await saveRows(draft)).toEqual({ step: "failed", message: "Cannot reach the server. Is the API running?" });
  });

  it("draftOf is what the flow builds from the preview", () => {
    expect(draftOf(PREVIEW as never, "TRAINEE").rows.map((r) => r.rowNumber)).toEqual([2, 3, 4]);
    expect(setAllDecisions(draftOf(PREVIEW as never, "TRAINEE"), "skip").rows.map((r) => r.decision)).toEqual(["skip", "skip", "add"]);
  });
});
