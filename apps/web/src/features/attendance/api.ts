"use client";

// Real API client for the attendance feature (E07). Every call goes through the shared client
// (lib/api-client.ts: Bearer token, one refresh on 401, the API's own error message).
// The API decides everything (scope, rules, the day status): nothing here calculates or checks a rule.
// Routes: apps/api/src/modules/attendance. Mapping and v2 notes: apps/api/src/modules/attendance/docs/web-alignment.md.

import { ApiError, request } from "@/lib/api-client";
import type {
  ErpAttendanceQuery,
  ErpAttendanceResponse,
  LeaveInput,
  LeaveItem,
  LeaveStatus,
  ManagedTrainee,
  ManualAttendanceInput,
  ManualAttendanceResult,
  MeetingsResponse,
  ReconItem,
  ReconciliationStatus,
} from "./types";

/** The text to show for a failed call: the API's own message. */
export function errorText(e: unknown, fallback = "Something went wrong. Try again."): string {
  return e instanceof ApiError || e instanceof Error ? e.message : fallback;
}

const qs = (params: Record<string, string | undefined>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
};

// ----- ERP attendance and Teams (derived) -----

/** ERP attendance of one user for a date range. `traineeId` only in the PM view. */
export function getErpAttendance(query: ErpAttendanceQuery): Promise<ErpAttendanceResponse> {
  return request<ErpAttendanceResponse>(`/attendance/erp${qs({ traineeId: query.traineeId, from: query.from, to: query.to })}`);
}

/** DS-meeting and DS-file notes read from the Blockers column. In the PM view `traineeId` picks one user; left out, every managed user. */
export function getMeetingRecords(query: ErpAttendanceQuery): Promise<MeetingsResponse> {
  return request<MeetingsResponse>(`/attendance/meetings${qs({ traineeId: query.traineeId, from: query.from, to: query.to })}`);
}

// ----- Leave -----

export function createLeaveRequest(input: LeaveInput): Promise<LeaveItem> {
  return request<LeaveItem>("/leave", { method: "POST", body: input });
}

export async function getMyLeave(): Promise<LeaveItem[]> {
  return (await request<{ items: LeaveItem[] }>("/leave/mine")).items;
}

/** PM: the leave requests of every user of the workspace. */
export async function listLeave(status?: LeaveStatus): Promise<LeaveItem[]> {
  return (await request<{ items: LeaveItem[] }>(`/leave${qs({ status })}`)).items;
}

export function decideLeaveRequest(id: string, approve: boolean, note: string): Promise<LeaveItem> {
  return request<LeaveItem>(`/leave/${encodeURIComponent(id)}/decision`, { method: "PATCH", body: { approve, note } });
}

// ----- Reconciliation -----

export function createReconciliation(dates: string[], reason: string): Promise<ReconItem> {
  return request<ReconItem>("/reconciliation", { method: "POST", body: { dates, reason } });
}

export async function getMyReconciliations(): Promise<ReconItem[]> {
  return (await request<{ items: ReconItem[] }>("/reconciliation/mine")).items;
}

/** PM: the reconciliation requests of every user of the workspace. */
export async function listReconciliations(status?: ReconciliationStatus): Promise<ReconItem[]> {
  return (await request<{ items: ReconItem[] }>(`/reconciliation${qs({ status })}`)).items;
}

export function resolveReconciliationRequest(id: string): Promise<ReconItem> {
  return request<ReconItem>(`/reconciliation/${encodeURIComponent(id)}/resolve`, { method: "PATCH", body: {} });
}

// ----- The PM's trainees -----

/**
 * Every active user of the workspace, for the user pickers. Any PM may read and manage the attendance of any of them.
 */
export async function getWorkspaceTrainees(): Promise<ManagedTrainee[]> {
  type Row = { userId: string; name: string; resource: ManagedTrainee["resource"] };
  type Page = { items: Row[]; totalPages: number };
  const out: ManagedTrainee[] = [];
  let page = 1;
  for (;;) {
    const r = await request<Page>(`/directory/users?page=${page}&pageSize=50`);
    for (const u of r.items) out.push({ userId: u.userId, name: u.name, resource: u.resource });
    if (page >= r.totalPages) break;
    page += 1;
  }
  return out;
}

// ----- PM-entered attendance -----

/** A PM writes one attendance row for a user they manage. The API marks it PM_ENTERED. */
export function createManualAttendance(input: ManualAttendanceInput): Promise<ManualAttendanceResult> {
  return request("/attendance/manual", { method: "POST", body: input });
}
