// Owner: E02. The Central R&D details of a user, shared by apps/api and apps/web.
// The values are kept exactly as a PM wrote them (trimmed at both ends; an empty value is saved as null). There are no fixed lists.

/** Longest value of each text field. The API refuses more; the web forms use the same numbers. */
export const CENTRAL_RND_LIMITS = {
  expertise: 200,
  billType: 100,
  sbu: 100,
  plannedStatus: 100,
  experience: 100,
  notes: 2000,
} as const;

/** The text fields, in the order the screens and the export show them. `nonBilledSince` is a date, so it is not in this list. */
export const CENTRAL_RND_TEXT_FIELDS = ['expertise', 'billType', 'sbu', 'plannedStatus', 'experience', 'notes'] as const;
export type CentralRndTextField = (typeof CENTRAL_RND_TEXT_FIELDS)[number];

/** The seven Central R&D fields of a user that a PM writes. Every one is null until a PM sets it. `nonBilledSince` is "YYYY-MM-DD". */
export interface CentralRndDetails {
  expertise: string | null;
  billType: string | null;
  /** "YYYY-MM-DD": the day since which the user is not billed. */
  nonBilledSince: string | null;
  sbu: string | null;
  /** Free text, for example the plan for the user. */
  plannedStatus: string | null;
  /** Free text, for example "3 years" (the PM's file calls it Yrs of Experience). */
  experience: string | null;
  notes: string | null;
}

/**
 * What the API sends: the seven fields and Duration (Days). `durationDays` is never stored and never sent in a request: it is the whole
 * number of days from `nonBilledSince` to today in Asia/Dhaka. It is null when there is no `nonBilledSince`, and also when that date is
 * still in the future (a future date is not a duration yet).
 */
export interface CentralRndDetailsResponse extends CentralRndDetails {
  durationDays: number | null;
}

/** The same seven fields in a request: left out = unchanged, null = cleared (an empty string also clears). There is no `durationDays` here: it is calculated. */
export type CentralRndDetailsInput = Partial<CentralRndDetails>;

/** Body of PATCH /directory/users/:userId/billing (Change billing). Both keys are required; null clears the value. Response: UserProfileResponse. */
export interface ChangeBillingRequest {
  billType: string | null;
  /** "YYYY-MM-DD" or null. */
  nonBilledSince: string | null;
}

/** GET /directory/users/central-rnd-values: what the Bill Type and SBU filters offer. Sorted, no empty values. */
export interface CentralRndValuesResponse {
  billTypes: string[];
  sbus: string[];
}
