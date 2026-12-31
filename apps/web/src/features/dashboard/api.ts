"use client";

// The real API client for the dashboards. Every figure is calculated by the API
// (apps/api/src/modules/dashboard): the pages only show what they get.

import { request } from "@/lib/api-client";
import type { PmDashboardResponse, TraineeDashboardResponse } from "@bs23/contracts";

/** GET /dashboard/pm: the figures over the users the signed-in PM manages. */
export function fetchPmDashboard(): Promise<PmDashboardResponse> {
  return request<PmDashboardResponse>("/dashboard/pm");
}

/** GET /dashboard/me: the signed-in user's own dashboard. */
export function fetchTraineeDashboard(): Promise<TraineeDashboardResponse> {
  return request<TraineeDashboardResponse>("/dashboard/me");
}
