// The two calls of the upload dialog, with what each answer means for the dialog. The pure rules are in user-import.ts; this file adds
// the API. A file that is too big (or not an .xlsx or .csv) is refused here, before anything is sent.

import { USER_IMPORT_ARCHIVE_TARGET_CODE, type UserResource } from "@bs23/contracts";
import { previewUserImport, saveUserImport } from "./api";
import { applyRejection, draftOf, fileProblem, NOTHING_SAVED_TEXT, savePayloadOf, withArchiveError, type ImportDraft, type Stage } from "./user-import";

/** A chosen file (of the chosen user type): the stage to show next. */
export async function checkFile(file: File, userType: UserResource): Promise<Stage> {
  const problem = fileProblem(file);
  if (problem) return { step: "choose", error: problem };
  const answer = await previewUserImport(file, userType);
  if (!answer.ok) return { step: "choose", error: answer.error };
  return { step: "check", draft: draftOf(answer.data!, userType), saving: false, notice: "" };
}

/**
 * Save sends every row, the user type and the archive. A 400 with rows brings the problems back onto the rows and nothing was saved; a 400
 * with the code IMPORT_ARCHIVE_TARGET (the API refused an archive target) shows its message above the "Not in this file" section; any other failure (a 409 when a row changed
 * meanwhile, a network error) shows the API's message and asks for the file again; a success shows the result.
 */
export async function saveRows(draft: ImportDraft): Promise<Stage> {
  const answer = await saveUserImport(savePayloadOf(draft));
  if (answer.ok) {
    const { created, updated, skipped, archived, emailNotSent } = answer.data!;
    return { step: "result", created, updated, skipped: skipped ?? 0, archived: archived ?? 0, emailNotSent };
  }
  if (answer.rows) return { step: "check", draft: applyRejection(draft, answer.rows), saving: false, notice: NOTHING_SAVED_TEXT };
  if (answer.status === 400 && answer.code === USER_IMPORT_ARCHIVE_TARGET_CODE) {
    return { step: "check", draft: withArchiveError(draft, answer.error), saving: false, notice: "" };
  }
  return { step: "failed", message: answer.error };
}
