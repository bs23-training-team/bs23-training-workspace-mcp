"use client";

// Real API client for this module. Connected so far: Add PM and Add user (E01's identity routes) and the teams of
// the signed-in PM (GET and POST /directory/teams).
// See docs/web-api-integration.md.

import type { UserImportError, UserImportMonthlyPreviewResponse, UserImportSaveRequest, UserImportSaveResponse, UserResource } from "@bs23/contracts";
import type { ActivateUserRequest, ArchiveUserRequest, ArchivedUserListResponse, CentralRndDetailsInput, CentralRndValuesResponse, ChangeBillingRequest, FeedbackVersionItem, MyDirectoryResponse, MyPmProfileResponse, SkillListResponse, TeamListItem, TeamListResponse, UpdateUserRequest, UserExportResponse, UserListQuery, UserListResponse, UserProfileResponse, UserSearchItem, UserSearchResponse } from "@bs23/contracts";
import type { UserProgressSummaryResponse } from "@bs23/contracts";
import { ApiError, request } from "@/lib/api-client";
import { fail, ok, type Result } from "@/lib/result";
import type { AttendanceMode, Position, Resource } from "@/lib/types";

export type ApiTeam = TeamListItem;

/** Shown once after an account is created (FR-AUTH-08). */
export interface AccountCredentials {
  name: string;
  accountId: string;
  email: string;
  tempPassword: string;
  /** True only when a mail provider really delivered the sign-in email. */
  emailSent: boolean;
}

type CreatedAccount = { name: string; email: string; emailSent: boolean };

async function run<T>(call: () => Promise<T>): Promise<Result<T>> {
  try {
    return ok(await call());
  } catch (e) {
    return fail(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
  }
}

/** Add PM (FR-DIR-09). The API checks every rule; the web only shows what came back. */
export function createPM(input: { name: string; email: string; pmCode: string; password: string }): Promise<Result<AccountCredentials>> {
  return run(async () => {
    const r = await request<CreatedAccount & { pmId: string }>("/auth/accounts/pms", {
      method: "POST",
      body: { pmId: input.pmCode.trim().toUpperCase(), name: input.name.trim(), email: input.email.trim(), password: input.password },
    });
    return { name: r.name, accountId: r.pmId, email: r.email, tempPassword: input.password, emailSent: r.emailSent };
  });
}

export interface TraineeInput {
  traineeId: string;
  name: string;
  email: string;
  tempPassword?: string;
  position: Position;
  attendanceMode: AttendanceMode;
  resource: Resource;
  onboardDate: string;
  /** Departure date (ISO). Empty is allowed only for a Central R&D user: the API then keeps no date and never archives the user by itself. */
  periodEnd: string;
  teamIds: string[];
  /** The Central R&D details (FR-DIR-010). The form sends them only for a Central R&D user; the API stores them as written. */
  centralRnd?: CentralRndDetailsInput;
}

/** Add user (FR-DIR-03). `input.teamIds` must be team IDs of the API (see `listWorkspaceTeams`). */
export function createTrainee(input: TraineeInput & { customPosition?: string }): Promise<Result<AccountCredentials>> {
  return run(async () => {
    const tempPassword = input.tempPassword ?? "";
    const r = await request<CreatedAccount & { userId: string }>("/auth/accounts/trainees", {
      method: "POST",
      body: {
        userId: input.traineeId.trim().toUpperCase(),
        name: input.name.trim(),
        email: input.email.trim(),
        temporaryPassword: tempPassword,
        position: input.position,
        ...(input.position === "OTHER" ? { customPosition: input.customPosition } : {}),
        attendanceMode: input.attendanceMode,
        resource: input.resource,
        onboardDate: input.onboardDate,
        ...(input.periodEnd ? { departureDate: input.periodEnd } : {}),
        teamIds: input.teamIds,
        ...input.centralRnd,
      },
    });
    return { name: r.name, accountId: r.userId, email: r.email, tempPassword, emailSent: r.emailSent };
  });
}

/** Every active team of the signed-in PM's workspace. Any PM may add a user to, rename or remove any of them. */
export function listWorkspaceTeams(): Promise<Result<ApiTeam[]>> {
  return run(async () => {
    const r = await request<TeamListResponse>("/directory/teams");
    return r.items;
  });
}

/** The signed-in PM becomes the PM of the new team. */
export function createTeam(name: string): Promise<Result<ApiTeam>> {
  return run(() => request<ApiTeam>("/directory/teams", { method: "POST", body: { name } }));
}

export function removeTeam(id: string): Promise<Result<void>> {
  return run(() => request<void>(`/directory/teams/${encodeURIComponent(id)}`, { method: "DELETE" }));
}

export function renameTeam(id: string, name: string): Promise<Result<void>> {
  return run(() => request<void>(`/directory/teams/${encodeURIComponent(id)}`, { method: "PATCH", body: { name } }));
}

/** Empty values are left out, so the API applies its own defaults. */
function queryString(query: UserListQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** One page of the All Users list. The API filters, pages and says which users the signed-in PM manages. */
export function listUsers(query: UserListQuery): Promise<Result<UserListResponse>> {
  return run(() => request<UserListResponse>(`/directory/users${queryString(query)}`));
}

/** What the Bill Type and SBU filters of the Central R&D view offer: the distinct values of the active Central R&D users (PM only). */
export function getCentralRndValues(): Promise<Result<CentralRndValuesResponse>> {
  return run(() => request<CentralRndValuesResponse>("/directory/users/central-rnd-values"));
}

/** Names for the "All skills" filter. */
export function listSkills(): Promise<Result<string[]>> {
  return run(async () => (await request<SkillListResponse>("/directory/skills")).items);
}

/** Personal information and feedback history of one user. The API always says `managedByYou: true`. */
export function getUserProfile(userId: string): Promise<Result<UserProfileResponse>> {
  return run(() => request<UserProfileResponse>(`/directory/users/${encodeURIComponent(userId)}`));
}

/** Saving always adds a new feedback version. Only the PM who manages the user may do it. */
export function saveFeedback(userId: string, text: string): Promise<Result<FeedbackVersionItem>> {
  return run(() => request<FeedbackVersionItem>(`/directory/users/${encodeURIComponent(userId)}/feedback`, { method: "POST", body: { text } }));
}

/** Edit user (FR-DIR-04). Only the PM who manages the user may do it. An archived user with a new departure date comes back. */
export function updateUser(userId: string, input: UpdateUserRequest): Promise<Result<UserProfileResponse>> {
  return run(() => request<UserProfileResponse>(`/directory/users/${encodeURIComponent(userId)}`, { method: "PUT", body: input }));
}

/** Change billing (FR-DIR-012): only Bill Type and Non-Billed Date change. The answer is the updated profile. */
export function changeBilling(userId: string, input: ChangeBillingRequest): Promise<Result<UserProfileResponse>> {
  return run(() => request<UserProfileResponse>(`/directory/users/${encodeURIComponent(userId)}/billing`, { method: "PATCH", body: input }));
}

/**
 * A PM sets a temporary password for a trainee (POST /auth/accounts/trainees/:userId/reset-password). The server makes the password
 * and answers it ONCE; the caller must not keep it anywhere but the dialog that shows it.
 */
export function resetTraineePassword(userId: string): Promise<Result<{ temporaryPassword: string }>> {
  return run(async () => {
    const r = await request<{ temporaryPassword: string }>(`/auth/accounts/trainees/${encodeURIComponent(userId)}/reset-password`, { method: "POST" });
    return { temporaryPassword: r.temporaryPassword };
  });
}

/** Archive a user by hand with a reason and a note. Only the PM who manages the user may do it. */
export function archiveUser(userId: string, input: ArchiveUserRequest): Promise<Result<UserProfileResponse>> {
  return run(() => request<UserProfileResponse>(`/directory/users/${encodeURIComponent(userId)}/archive`, { method: "POST", body: input }));
}

/** Bring an archived user back to All Users. A new departure date is needed when the old one has passed. */
export function activateUser(userId: string, input: ActivateUserRequest): Promise<Result<UserProfileResponse>> {
  return run(() => request<UserProfileResponse>(`/directory/users/${encodeURIComponent(userId)}/activate`, { method: "POST", body: input }));
}

/** The Archive: users whose departure date has passed. The API says `managedByYou` (always true) for each one. */
export function listArchivedUsers(): Promise<Result<ArchivedUserListResponse["items"]>> {
  return run(async () => (await request<ArchivedUserListResponse>("/directory/archive")).items);
}

/** The header search of a PM: users (active and archived) found by name or User ID, at most a few. The email is not searched. */
export function searchUsers(text: string): Promise<Result<UserSearchItem[]>> {
  return run(async () => (await request<UserSearchResponse>(`/directory/search?q=${encodeURIComponent(text)}`)).items);
}

/** The signed-in PM's own profile (Settings > Account). */
export function getMyPmProfile(): Promise<Result<MyPmProfileResponse>> {
  return run(() => request<MyPmProfileResponse>("/directory/pm-me"));
}

/** A PM changes only the display name and the bio. */
export function saveMyPmProfile(name: string, bio: string): Promise<Result<MyPmProfileResponse>> {
  return run(() => request<MyPmProfileResponse>("/directory/pm-me", { method: "PUT", body: { name, bio } }));
}

/** Replaces the PM's picture. `dataUrl` is a small JPG, PNG or WebP data URL (the API refuses more than 60 KB). */
export function saveMyPmPhoto(dataUrl: string): Promise<Result<MyPmProfileResponse>> {
  return run(() => request<MyPmProfileResponse>("/directory/pm-me/photo", { method: "PUT", body: { dataUrl } }));
}

export function removeMyPmPhoto(): Promise<Result<MyPmProfileResponse>> {
  return run(() => request<MyPmProfileResponse>("/directory/pm-me/photo", { method: "DELETE" }));
}

/** The signed-in user's own Profile & settings page. */
export function getMyProfile(): Promise<Result<MyDirectoryResponse>> {
  return run(() => request<MyDirectoryResponse>("/directory/me"));
}

/** A user changes only the display name and the bio. */
export function saveMyProfile(name: string, bio: string): Promise<Result<MyDirectoryResponse>> {
  return run(() => request<MyDirectoryResponse>("/directory/me", { method: "PUT", body: { name, bio } }));
}

/** Replaces the user's picture. `dataUrl` is a small JPG, PNG or WebP data URL (the API refuses more than 60 KB). */
export function saveMyPhoto(dataUrl: string): Promise<Result<MyDirectoryResponse>> {
  return run(() => request<MyDirectoryResponse>("/directory/me/photo", { method: "PUT", body: { dataUrl } }));
}

export function removeMyPhoto(): Promise<Result<MyDirectoryResponse>> {
  return run(() => request<MyDirectoryResponse>("/directory/me/photo", { method: "DELETE" }));
}

/** Every user for "Export all user info". The page builds the XLSX file from these rows. */
export function exportUsers(): Promise<Result<UserExportResponse["rows"]>> {
  return run(async () => (await request<UserExportResponse>("/directory/export/users")).rows);
}

/**
 * The course progress, attendance and sprint columns of the All Users table, for the users on the page. The figures
 * belong to other modules, so they come from the dashboard API in one batched call (GET /dashboard/pm/user-summaries).
 */
export function listUserSummaries(userIds: string[]): Promise<Result<UserProgressSummaryResponse>> {
  return run(() => request<UserProgressSummaryResponse>(`/dashboard/pm/user-summaries?ids=${userIds.map(encodeURIComponent).join(",")}`));
}

/** What the 400 of the user upload carries: the rows that still have a problem. Nothing was saved. */
export interface RejectedImportRow {
  rowNumber: number;
  errors: UserImportError[];
}

/**
 * A failed result. A 400 of the save also carries the rows the API refused (`rows`); any failure of the API carries its `status`
 * and, when the API names it, its `code` (the 400 that refuses an archive target has the code IMPORT_ARCHIVE_TARGET and no rows;
 * a network failure has no status).
 */
export type ImportResult<T> = { ok: true; data?: T } | { ok: false; error: string; status?: number; code?: string; rows?: RejectedImportRow[] };

/** The `rows` of an error answer, kept only when every entry has the shape the screen reads. */
function rejectedRows(value: unknown): RejectedImportRow[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows: RejectedImportRow[] = [];
  for (const entry of value) {
    const row = entry as Partial<RejectedImportRow> | null;
    if (!row || typeof row.rowNumber !== "number" || !Array.isArray(row.errors)) return undefined;
    rows.push({ rowNumber: row.rowNumber, errors: row.errors.filter((e): e is UserImportError => typeof e?.field === "string" && typeof e?.message === "string") });
  }
  return rows;
}

/**
 * Step 1 of the user upload (POST /auth/accounts/imports/preview): sends the file as multipart, field "file", and the user type of the
 * file, field "userType" (the API then also lists the users of that type who are missing from the file). The answer has every row and
 * every problem; nothing is saved. The API checks the type and the size (5 MB) again and answers with its own message.
 */
export function previewUserImport(file: File, userType: UserResource): Promise<Result<UserImportMonthlyPreviewResponse>> {
  const form = new FormData();
  form.append("userType", userType);
  form.append("file", file);
  return run(() => request<UserImportMonthlyPreviewResponse>("/auth/accounts/imports/preview", { method: "POST", form }));
}

/**
 * Step 2 of the user upload (POST /auth/accounts/imports): sends ALL rows (each new user with its decision), the user type of the file
 * and the users to archive. The API checks them again and saves all or none. A 400 comes back with `rows`, the rows that still have a
 * problem, so the screen can mark them again; a 400 with the code IMPORT_ARCHIVE_TARGET refuses an archive target. There is no password in the answer.
 */
export async function saveUserImport(body: UserImportSaveRequest): Promise<ImportResult<UserImportSaveResponse>> {
  try {
    return ok(await request<UserImportSaveResponse>("/auth/accounts/imports", { method: "POST", body, keepRows: true }));
  } catch (e) {
    if (!(e instanceof ApiError)) return fail("Something went wrong. Try again.");
    const refused = e.status === 400 ? rejectedRows(e.rows) : undefined;
    const failure = { ok: false as const, error: e.message, status: e.status, ...(e.code ? { code: e.code } : {}) };
    return refused ? { ...failure, rows: refused } : failure;
  }
}
