// The "Incomplete" mark of a user (ADR-0018): a user upload gave this user a default for a field it could not read or that was empty.
// The mark stays until a PM saves Edit user (the API clears it then). Pure words and rules, so every screen says the same thing.

import type { AutoFilledField } from "@bs23/contracts";

export const INCOMPLETE_LABEL = "Incomplete";

/** The fields a default can fill, as the screens name them. */
export const AUTO_FILLED_LABEL: Record<AutoFilledField, string> = {
  position: "Position",
  attendanceMode: "Attendance mode",
  onboardDate: "Onboarding date",
};

/** Is the user marked? Only when the list has a field. A missing list (an older API answer) is not a mark. */
export const isIncomplete = (fields?: readonly AutoFilledField[] | null): boolean => Boolean(fields && fields.length > 0);

/** "Position", "Position and Attendance mode", "Position, Attendance mode and Onboarding date". */
export function listOfFields(fields: readonly AutoFilledField[]): string {
  const names = fields.map((field) => AUTO_FILLED_LABEL[field]);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The sentence under the badge and at the top of the profile: which fields got a default. */
export function incompleteText(fields: readonly AutoFilledField[]): string {
  return `${listOfFields(fields)} ${fields.length === 1 ? "was" : "were"} filled with a default by an upload.`;
}

/** The line under a field of Edit user that an upload filled with a default. */
export const DEFAULT_FIELD_NOTE = "Filled by an upload default. Check it before saving.";

/** Is this field one an upload filled with a default? */
export const isAutoFilled = (fields: readonly AutoFilledField[] | null | undefined, field: AutoFilledField): boolean => Boolean(fields?.includes(field));
