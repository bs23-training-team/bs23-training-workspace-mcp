// The sheet of "Export all user info" (FR-DIR-014), built from the rows of GET /directory/export/users. Pure: the page only
// hands the result to the XLSX writer. The export always has the Central R&D columns, for every user, named as the PM's file names them.

import type { UserExportRow } from "@bs23/contracts";
import { CENTRAL_RND_LABEL } from "./central-rnd";
import { formatDate, POSITION_LABEL, RESOURCE_LABEL, tenureLabel } from "@/lib/utils";

export const EXPORT_HEAD = [
  "Name",
  "User ID",
  "Email",
  "Position",
  "Resources",
  "Skills",
  "Teams",
  "Onboarding date",
  "Departure date",
  "Tenure",
  CENTRAL_RND_LABEL.expertise,
  CENTRAL_RND_LABEL.billType,
  CENTRAL_RND_LABEL.nonBilledSince,
  CENTRAL_RND_LABEL.sbu,
  CENTRAL_RND_LABEL.plannedStatus,
  CENTRAL_RND_LABEL.durationDays,
  CENTRAL_RND_LABEL.experience,
  CENTRAL_RND_LABEL.notes,
] as const;

/** Column widths, in the order of `EXPORT_HEAD`. */
export const EXPORT_WIDTHS = [24, 12, 30, 14, 14, 30, 20, 16, 16, 14, 24, 14, 16, 12, 24, 14, 16, 40];

/**
 * One user as the cells of the sheet, in the order of `EXPORT_HEAD`. Every cell is a plain string, saved exactly as written:
 * the sheet gets no formula guard, because `exportSheet` makes every value a string cell, which a spreadsheet shows as text and
 * never evaluates. Duration (Days) is the number the API calculated, as text, or empty when there is none.
 */
export function exportRow(u: UserExportRow): string[] {
  return [
    u.name,
    u.userId,
    u.email,
    u.customPosition ?? POSITION_LABEL[u.position],
    RESOURCE_LABEL[u.resource],
    u.skills.join(", "),
    u.teams.join(", "),
    formatDate(u.onboardDate),
    u.departureDate ? formatDate(u.departureDate) : "Not set",
    tenureLabel(u.onboardDate),
    u.expertise ?? "",
    u.billType ?? "",
    u.nonBilledSince ? formatDate(u.nonBilledSince) : "",
    u.sbu ?? "",
    u.plannedStatus ?? "",
    u.durationDays === null ? "" : String(u.durationDays),
    u.experience ?? "",
    u.notes ?? "",
  ];
}

/** A cell the XLSX writer gets: `value` is always a string, so the writer stores it as a string cell, never as a formula. */
export type SheetCell = { value: string; fontWeight?: "bold"; backgroundColor?: string };

/** The whole sheet: a bold heading row, then one row per user. */
export function exportSheet(users: UserExportRow[]): SheetCell[][] {
  const head = EXPORT_HEAD.map((value) => ({ value, fontWeight: "bold" as const, backgroundColor: "#e8eefc" }));
  const body = users.map((u) => exportRow(u).map((value) => ({ value })));
  return [head, ...body];
}
