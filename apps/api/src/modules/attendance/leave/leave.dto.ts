import type { LeaveItem, LeaveStatus, LeaveTypeLabel } from '@bs23/contracts';

export type { LeaveItem, LeaveStatus, LeaveTypeLabel };
// Leave types. The JSON shapes (LeaveItem, LeaveTypeLabel, LeaveStatus) are shared in packages/contracts/src/attendance.
// The JSON shape follows the web model `LeaveRequest` (the old browser mock, removed on 2026-12-13), see docs/web-alignment.md.

/** Database enum values. */
export type LeaveTypeDb = 'PERSONAL' | 'ANNUAL' | 'OTHER_APPROVED';

export const LEAVE_TYPE_LABELS: Record<LeaveTypeDb, LeaveTypeLabel> = {
  PERSONAL: 'Personal',
  ANNUAL: 'Annual',
  OTHER_APPROVED: 'Other approved',
};
export const LEAVE_TYPE_FROM_LABEL: Record<LeaveTypeLabel, LeaveTypeDb> = {
  Personal: 'PERSONAL',
  Annual: 'ANNUAL',
  'Other approved': 'OTHER_APPROVED',
};
export const LEAVE_STATUSES: readonly LeaveStatus[] = ['PENDING', 'APPROVED', 'DECLINED'];
