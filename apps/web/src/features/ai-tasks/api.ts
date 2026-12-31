"use client";

// API client of the PM's AI tasks (page /pm/ai-tasks and the dashboard card).

import type { AiTaskPmItem, AiTaskPmSummary } from "@bs23/contracts";
import { ApiError, request } from "@/lib/api-client";

export function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : "Something went wrong. Try again.";
}

export const fetchAiTaskSummary = () => request<AiTaskPmSummary>("/pm/ai-tasks/summary");
export type AiTaskGroup = "open" | "finished";
/** The Open tab (waiting, running, failed) or the Finished tab (done, cancelled). */
export const fetchAiTasks = (group: AiTaskGroup = "open") => request<AiTaskPmItem[]>(`/pm/ai-tasks?group=${group}`);
export const requeueAiTask = (id: string) => request<{ id: string; status: string }>(`/pm/ai-tasks/${encodeURIComponent(id)}/requeue`, { method: "POST" });
export const cancelAiTask = (id: string) => request<{ id: string; status: string }>(`/pm/ai-tasks/${encodeURIComponent(id)}/cancel`, { method: "POST" });
