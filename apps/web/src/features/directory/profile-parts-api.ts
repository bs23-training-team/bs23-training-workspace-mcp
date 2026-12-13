"use client";

// Read-only calls behind the Skills, Learning and Sprint parts of one user's profile (PM side). Each route is owned by another
// module (E03 assessment, E05 learning, E06 sprint); the API decides what a PM may read, this file only asks.
// Every PM of the workspace may read every user (docs/architecture.md section 4.3).

import type { LearnerRoadmap, SprintBoardView, SprintHistoryView, SprintSummaryView, UserSkillProfile } from "@bs23/contracts";
import { request } from "@/lib/api-client";

const id = (userId: string) => encodeURIComponent(userId);

export const getUserSkillProfile = (userId: string) => request<UserSkillProfile>(`/assessment/users/${id(userId)}/skill-profile`);
export const getUserRoadmap = (userId: string) => request<LearnerRoadmap>(`/learning/users/${id(userId)}/roadmap`);
export const getUserSprintSummary = (userId: string) => request<SprintSummaryView>(`/pm/sprint/users/${id(userId)}/summary`);
export const getUserSprintHistory = (userId: string, limit = 14) => request<SprintHistoryView>(`/pm/sprint/users/${id(userId)}/history?limit=${limit}`);
export const getUserSprintBoard = (userId: string, date: string) => request<SprintBoardView>(`/pm/sprint/users/${id(userId)}/board?date=${encodeURIComponent(date)}`);
