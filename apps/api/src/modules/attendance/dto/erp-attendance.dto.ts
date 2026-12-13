// Types local to the attendance module. If a shared type is wanted, see docs/contract-proposal.md.
// lateMinutes is returned (stored value or null). The calculation never uses it.

import type { ErpAttendanceResponse as ContractErpAttendanceResponse } from '@bs23/contracts';

export type ErpAttendanceResponse = ContractErpAttendanceResponse;

export interface ErpAttendanceQuery {
  traineeId?: string;
  from?: string;
  to?: string;
}

/** The caller, taken from req.user only. */
export interface AttendanceActor {
  role: 'PM' | 'USER';
  sub: string; // pmId for a PM, userId for a trainee
  workspaceId: string;
}

/** Longest range one request may ask for. */
export const MAX_RANGE_DAYS = 62;
