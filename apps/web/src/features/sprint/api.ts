"use client";

// The real API client for the sprint module (E06).
// Routes: apps/api/src/modules/sprint/*.controller.ts
//
// Every call goes through the one shared client (@/lib/api-client), which adds the
// `Authorization: Bearer` header, refreshes the token once on a 401 and throws an ApiError
// carrying the API's own message. The web never sends `x-actor-*` or `x-workspace-id`: the
// API takes the caller from `req.user`.
//
// The request and response types come from @bs23/contracts, so the web and the API cannot drift.

import { request, requestBlob } from "@/lib/api-client";
import type { SprintBoardView, SprintHistoryView, SprintMeetingBannerView, SprintReportType, SprintReportView, SprintSavedCellView, SprintSheetColumn, SprintSheetView, SprintSubmissionView, SprintSummaryView, SprintTaskCategory, SprintTaskView, SprintWeekView, TaskOwnerView } from "@bs23/contracts";

// -------------------------------------------------------------------------------------------
// The user side (SRS 5.3)
// -------------------------------------------------------------------------------------------

/** GET /sprint/task-owners?kind= — the owners a task can be done for (U1). */
export function fetchTaskOwners(kind: SprintTaskCategory): Promise<TaskOwnerView[]> {
  return request<TaskOwnerView[]>(`/sprint/task-owners?kind=${encodeURIComponent(kind)}`);
}

/** GET /sprint/board?date= — the board of one day (U2). Without a date the API answers today. */
export function fetchBoard(date?: string): Promise<SprintBoardView> {
  const query = date ? `?date=${encodeURIComponent(date)}` : "";
  return request<SprintBoardView>(`/sprint/board${query}`);
}

/** POST /sprint/tasks — create a task (U3). */
export function createTask(input: {
  title: string;
  description: string;
  date: string;
  plannedHours: number;
  actualHours?: number;
  blocker?: string;
  category?: SprintTaskCategory;
  ownerId?: string;
}): Promise<SprintTaskView> {
  return request<SprintTaskView>("/sprint/tasks", { method: "POST", body: input });
}

/** PATCH /sprint/tasks/:id — update one of my own tasks (U4). */
export function updateTask(
  id: string,
  input: {
    title?: string;
    description?: string;
    plannedHours?: number;
    actualHours?: number;
    blocker?: string;
    done?: boolean;
  },
): Promise<SprintTaskView> {
  return request<SprintTaskView>(`/sprint/tasks/${encodeURIComponent(id)}`, { method: "PATCH", body: input });
}

/** DELETE /sprint/tasks/:id — delete one of my own tasks (U5). The API soft-deletes it. */
export function deleteTask(id: string): Promise<void> {
  return request<void>(`/sprint/tasks/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** POST /sprint/carry-forward — carry the previous working day's open tasks to this day (U6). */
export function carryForward(date: string): Promise<{ carried: SprintTaskView[] }> {
  return request<{ carried: SprintTaskView[] }>("/sprint/carry-forward", { method: "POST", body: { date } });
}

/** POST /sprint/submit — submit today's sprint (U7). A second submit on the same day is a 409. */
export function submitSprint(): Promise<SprintSubmissionView> {
  return request<SprintSubmissionView>("/sprint/submit", { method: "POST" });
}

/** GET /sprint/summary — the two-week summary (U8). */
export function fetchSummary(): Promise<SprintSummaryView> {
  return request<SprintSummaryView>("/sprint/summary");
}

/** GET /sprint/history?cursor=&limit= — the history, newest day first (U9). */
export function fetchHistory(cursor?: string, limit = 50): Promise<SprintHistoryView> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  return request<SprintHistoryView>(`/sprint/history?${params.toString()}`);
}

/** GET /sprint/meeting — the next meeting, for the banner (U10). */
export function fetchMeeting(): Promise<SprintMeetingBannerView> {
  return request<SprintMeetingBannerView>("/sprint/meeting");
}

// -------------------------------------------------------------------------------------------
// The PM side (SRS 5.4)
// -------------------------------------------------------------------------------------------

/** GET /pm/sprint/weeks?teamId= — the sprint weeks of one of the PM's own teams (P1). */
export function fetchSprintWeeks(teamId: string): Promise<SprintWeekView[]> {
  return request<SprintWeekView[]>(`/pm/sprint/weeks?teamId=${encodeURIComponent(teamId)}`);
}

/** POST /pm/sprint/weeks — add a sprint week to a team (P2). */
export function addSprintWeek(teamId: string, weekStart: string): Promise<SprintWeekView> {
  return request<SprintWeekView>("/pm/sprint/weeks", { method: "POST", body: { teamId, weekStart } });
}

/** GET /pm/sprint/weeks/:id/sheet — the team sheet of a sprint week (P3). */
export function fetchSheet(weekId: string): Promise<SprintSheetView> {
  return request<SprintSheetView>(`/pm/sprint/weeks/${encodeURIComponent(weekId)}/sheet`);
}

/**
 * PUT /pm/sprint/cells — save one cell of the team sheet (P4).
 *
 * `expectedVersion` is the optimistic lock: the version the editor last saw. A cell somebody
 * else changed in the meantime is refused with 409 `CELL_CONFLICT`, never overwritten.
 */
export function saveCell(input: {
  weekId: string;
  userId: string;
  date: string;
  column: SprintSheetColumn;
  value: string;
  expectedVersion: number;
}): Promise<SprintSavedCellView> {
  return request<SprintSavedCellView>("/pm/sprint/cells", { method: "PUT", body: input });
}

/**
 * GET /pm/sprint/reports?type=&date=&teamId= — the sprint report (P6).
 *
 * `teamId` is optional: without it the report covers every team of the PM.
 */
export function fetchReport(type: SprintReportType, date: string, teamId?: string): Promise<SprintReportView> {
  const params = new URLSearchParams({ type, date });
  if (teamId) params.set("teamId", teamId);
  return request<SprintReportView>(`/pm/sprint/reports?${params.toString()}`);
}

/**
 * GET /pm/sprint/weeks/:id/export — the sheet of a sprint week as an XLSX file (P5).
 *
 * The file is built on the backend, so the download and the screen can never disagree.
 */
export function exportSheetXlsx(weekId: string): Promise<Blob> {
  return requestBlob(`/pm/sprint/weeks/${encodeURIComponent(weekId)}/export`);
}
