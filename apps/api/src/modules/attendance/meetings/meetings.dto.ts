// Types local to the attendance module. No emails or other personal fields beyond the name.
import type { AttendanceMeetingRecord, AttendanceMeetingsResponse, AttendanceMeetingStatus } from '@bs23/contracts';

// same values as BlockerKind
export type MeetingRecord = AttendanceMeetingRecord;
export type MeetingsResponse = AttendanceMeetingsResponse;

export interface MeetingsQuery {
  traineeId?: string;
  from?: string;
  to?: string;
}

export const MEETINGS_NOTE = 'Derived from the Blockers column of the DS sheet. There is no Teams API.';

/** What a trainee reads in `text`: a fixed label, not the PM's full note (the DS sheet is a PM-only area). */
export const TRAINEE_LABEL: Record<AttendanceMeetingStatus, string> = {
  NOT_ATTENDED: 'Did not attend the DS meeting',
  NOT_ON_TIME: 'Did not join the DS meeting on time',
  FILE_NOT_UPDATED_ON_TIME: 'DS file not updated on time',
};
