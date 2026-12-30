// The sheet of "Export all user info" (FR-DIR-014), built from the rows of GET /directory/export/users. Pure: the page only
// hands the result to the XLSX writer. The export always has the Central R&D columns, for every user.

import type { UserExportRow } from "@bs23/contracts";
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
  "Expertise",
  "Bill Type",
  "Non-billed Since",
  "SBU",
  "Duration",
  "Experience",
  "Notes",
] as const;

/** Column widths, in the order of `EXPORT_HEAD`. */
export const EXPORT_WIDTHS = [24, 12, 30, 14, 14, 30, 20, 16, 16, 14, 24, 14, 16, 12, 14, 14, 40];

/**
 * A text that starts with =, +, - or @ is read as a formula by a spreadsheet program, so it gets a leading apostrophe:
 * the cell is then plain text. Every text column goes through this, since a PM or a user writes most of them.
 */
export function guardFormula(text: string): string {
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

/** One user as the cells of the sheet, in the order of `EXPORT_HEAD`. Every cell is text and passes through `guardFormula`. */
export function exportRow(u: UserExportRow): string[] {
  const cells = [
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
    u.duration ?? "",
    u.experience ?? "",
    u.notes ?? "",
  ];
  return cells.map(guardFormula);
}
