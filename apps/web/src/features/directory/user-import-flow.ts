// The two calls of the upload dialog, with what each answer means for the dialog. The pure rules are in user-import.ts; this file adds
// the API. A file that is too big (or not an .xlsx or .csv) is refused here, before anything is sent.

import { previewUserImport, saveUserImport } from "./api";
import { applyRejection, draftOf, fileProblem, NOTHING_SAVED_TEXT, saveRowsOf, type ImportDraft, type Stage } from "./user-import";

/** A chosen file: the stage to show next. */
export async function checkFile(file: File): Promise<Stage> {
  const problem = fileProblem(file);
  if (problem) return { step: "choose", error: problem };
  const answer = await previewUserImport(file);
  if (!answer.ok) return { step: "choose", error: answer.error };
  return { step: "check", draft: draftOf(answer.data!), saving: false, notice: "" };
}

/**
 * Save sends every row. A 400 brings the problems back onto the rows and nothing was saved; any other failure (a 409 when a row changed
 * meanwhile, a network error) shows the API's message and asks for the file again; a success shows the result.
 */
export async function saveRows(draft: ImportDraft): Promise<Stage> {
  const answer = await saveUserImport(saveRowsOf(draft));
  if (answer.ok) {
    const { created, updated, emailNotSent } = answer.data!;
    return { step: "result", created, updated, emailNotSent };
  }
  if ("rows" in answer) return { step: "check", draft: applyRejection(draft, answer.rows), saving: false, notice: NOTHING_SAVED_TEXT };
  return { step: "failed", message: answer.error };
}
