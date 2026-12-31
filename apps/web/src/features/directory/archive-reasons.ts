import type { ArchiveReason } from "@bs23/contracts";

/** The reasons of Archive user, as the PM reads them. Shared by that dialog and by the archive part of the user upload. */
export const ARCHIVE_REASON_LABEL: Record<ArchiveReason, string> = {
  COMPLETED_TRAINING: "Completed training",
  MOVED_TO_SBU: "Moved to SBU",
  MOVED_TO_OTHER_SIDE: "Moved to another side",
  LEFT_COMPANY: "Left the company",
  OTHER: "Other",
};
