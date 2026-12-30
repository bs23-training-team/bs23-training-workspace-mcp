// Pure helpers of the Central R&D details (FR-DIR-010 to FR-DIR-013): the columns of the All Users view, the sort order of
// its headings and the form values of Add user, Edit user and Change billing. No React and no API here, so every rule can
// be tested without a browser. The API checks every rule again; the web only shapes what the PM types.

import type { CentralRndDetails, CentralRndDetailsInput, CentralRndTextField, SortDirection, UserListSort } from "@bs23/contracts";

/**
 * The names of the Central R&D columns, exactly as the PM's file writes them. The table, the forms, the profile cards, the export
 * and the messages of the API use these names. (Duration (Days) is a calculated number, so it is on screens and in the export only.)
 */
export const CENTRAL_RND_LABEL = {
  expertise: "Expertise",
  billType: "Bill Type",
  nonBilledSince: "Non-Billed Date",
  sbu: "SBU",
  plannedStatus: "Planned Status",
  durationDays: "Duration (Days)",
  experience: "Yrs of Experience",
  notes: "Note",
} as const;

/** The extra columns of All Users when the Resources filter is Central RND, in the order of the PM's file. */
export const CENTRAL_RND_HEAD = [
  "Employee ID",
  CENTRAL_RND_LABEL.expertise,
  CENTRAL_RND_LABEL.billType,
  CENTRAL_RND_LABEL.nonBilledSince,
  CENTRAL_RND_LABEL.sbu,
  CENTRAL_RND_LABEL.plannedStatus,
  CENTRAL_RND_LABEL.durationDays,
  CENTRAL_RND_LABEL.experience,
  CENTRAL_RND_LABEL.notes,
  "Actions",
] as const;

/** The value a screen shows for a Central R&D field nobody has filled in yet. */
export const NOT_SET = "Not set";

/** Duration (Days) on a screen: the number of days, or "Not set" when there is no non-billed date yet (or it is still in the future). */
export function shownDays(durationDays: number | null): string {
  return durationDays === null ? NOT_SET : String(durationDays);
}

/** The filter value of the Resources select that opens the Central R&D view. */
export const CENTRAL_RND_FILTER = "CENTRAL_RND";

/** What the PM chose with the headings. `name` ascending is the normal order of All Users. */
export interface SortState {
  sort: UserListSort;
  dir: SortDirection;
}

export const DEFAULT_SORT: SortState = { sort: "name", dir: "asc" };

/** The columns whose heading can be clicked. */
export type SortableColumn = Exclude<UserListSort, "name">;

/** A click on a heading: first ascending, then descending, then back to the normal order. Another heading starts at ascending. */
export function nextSort(current: SortState, column: SortableColumn): SortState {
  if (current.sort !== column) return { sort: column, dir: "asc" };
  return current.dir === "asc" ? { sort: column, dir: "desc" } : DEFAULT_SORT;
}

/** What a screen reader hears for a heading: the current order and what a click does. */
export function sortLabel(current: SortState, column: SortableColumn, title: string): string {
  const next = nextSort(current, column);
  const now = current.sort === column ? (current.dir === "asc" ? "sorted ascending" : "sorted descending") : "not sorted";
  const then = next.sort === column ? (next.dir === "asc" ? "sort ascending" : "sort descending") : "go back to the normal order";
  return `${title}, ${now}. Click to ${then}.`;
}

/** The text of a field on a screen: the value as written, or "Not set". */
export function shownValue(value: string | null): string {
  return value ? value : NOT_SET;
}

/** The seven values as the text boxes of a form hold them: nothing is `null`, an empty box is "". */
export type CentralRndForm = Record<CentralRndTextField | "nonBilledSince", string>;

export function centralRndFormOf(details: CentralRndDetails): CentralRndForm {
  return {
    expertise: details.expertise ?? "",
    billType: details.billType ?? "",
    nonBilledSince: details.nonBilledSince ?? "",
    sbu: details.sbu ?? "",
    plannedStatus: details.plannedStatus ?? "",
    experience: details.experience ?? "",
    notes: details.notes ?? "",
  };
}

export const EMPTY_CENTRAL_RND_FORM: CentralRndForm = centralRndFormOf({
  expertise: null,
  billType: null,
  nonBilledSince: null,
  sbu: null,
  plannedStatus: null,
  experience: null,
  notes: null,
});

/** One box of a form as the API wants it: written as typed, trimmed; an empty box is `null`, which clears the value. */
export function textOrNull(value: string): string | null {
  const text = value.trim();
  return text ? text : null;
}

/** All seven fields of a form as a request body. Every key is sent, so a box the PM emptied clears the value. */
export function centralRndRequest(form: CentralRndForm): CentralRndDetails {
  return {
    expertise: textOrNull(form.expertise),
    billType: textOrNull(form.billType),
    nonBilledSince: textOrNull(form.nonBilledSince),
    sbu: textOrNull(form.sbu),
    plannedStatus: textOrNull(form.plannedStatus),
    experience: textOrNull(form.experience),
    notes: textOrNull(form.notes),
  };
}

/**
 * The details a form sends. They belong to Central R&D users only: for any other Resources choice nothing is sent, so a
 * stray value typed before the choice changed never reaches the API. Returns `undefined` for those users.
 */
export function centralRndPart(resource: string, form: CentralRndForm): CentralRndDetailsInput | undefined {
  return resource === CENTRAL_RND_FILTER ? centralRndRequest(form) : undefined;
}

/**
 * The departure date of a form. It is optional for Central R&D only; every other user needs one after the onboarding date.
 * Returns the message to show, or `null` when the date is fine.
 */
export function departureProblem(resource: string, onboardDate: string, departureDate: string): string | null {
  if (!departureDate) return resource === CENTRAL_RND_FILTER ? null : "Choose a departure date.";
  if (onboardDate && departureDate <= onboardDate) return "The departure date must be after the onboarding date.";
  return null;
}

/** The hint under the departure date of a Central R&D user. */
export const NO_DEPARTURE_HINT = "Optional for Central R&D. A user with no departure date is never archived automatically.";

/**
 * The note under the departure date. A Central R&D user may have no date, so the hint about archiving always shows for that
 * user; for every other user the note stays as it was.
 */
export function departureNote(resource: string, departureDate: string, base: string): string {
  if (resource !== CENTRAL_RND_FILTER) return base;
  return departureDate ? `${base} ${NO_DEPARTURE_HINT}` : NO_DEPARTURE_HINT;
}
