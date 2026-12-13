// Types of the attendance API routes (E07). They live in packages/contracts/src/attendance (shared with the API);
// this file only re-exports them under the names the screens use, and keeps the types that are only the web's.

export type {
  AttendanceMeetingRecord as MeetingRecord,
  AttendanceMeetingStatus as MeetingStatus,
  AttendanceMeetingsResponse as MeetingsResponse,
  ErpAttendanceResponse,
  ErpDay,
  LeaveItem,
  LeaveRequestInput as LeaveInput,
  LeaveStatus,
  ManualAttendanceInput,
  ManualAttendanceResult,
  ReconciliationStatus,
  ReconItem,
} from "@bs23/contracts";

export interface ErpAttendanceQuery {
  /** PM view only. A trainee never sends it. */
  traineeId?: string;
  from: string;
  to: string;
}

// The PM's users (GET /directory/users, the directory module).
export interface ManagedTrainee {
  userId: string;
  name: string;
  resource: "TRAINEE" | "CENTRAL_RND" | "INDUSTRIAL_ATTACHMENT" | "SBU";
}
