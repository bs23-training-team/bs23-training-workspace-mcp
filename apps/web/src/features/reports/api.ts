/**
 * API client for E08 (Reports) feature.
 * Uses the shared E01 API client (@/lib/api-client) for Bearer auth and automatic token refresh.
 */

import type { MyLiveReport, MyPublishedReport, MyPublishedReportList, PmReportRecord, PmReportResponse, ReportFileDto, ReportPeriodType, ReportSectionData, ReportVersionDetail, UserListItem, UserListResponse } from './types';
import { request } from '@/lib/api-client';

/** Every active user of the PM's workspace (any PM may work on any user's report). */
export async function listManagedUsers(): Promise<UserListItem[]> {
  const firstPage = await request<UserListResponse>('/directory/users?page=1&pageSize=50');
  const items = [...firstPage.items];
  for (let page = 2; page <= firstPage.totalPages; page += 1) {
    const next = await request<UserListResponse>(`/directory/users?page=${page}&pageSize=50`);
    items.push(...next.items);
  }
  return items;
}

export async function getPmReport(params: {
  userId: string;
  periodType: ReportPeriodType;
  periodStart: string;
  periodEnd: string;
}): Promise<PmReportResponse> {
  const query = new URLSearchParams({
    userId: params.userId,
    periodType: params.periodType,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
  });

  return request<PmReportResponse>(`/pm/reports?${query.toString()}`);
}

export async function prepareReport(params: {
  userId: string;
  periodType: ReportPeriodType;
  periodStart: string;
  periodEnd: string;
}): Promise<PmReportRecord> {
  return request<PmReportRecord>('/pm/reports/prepare', {
    method: 'POST',
    body: params,
  });
}

export async function getReportVersion(
  reportId: string,
  versionId: string,
): Promise<ReportVersionDetail> {
  return request<ReportVersionDetail>(
    `/pm/reports/${encodeURIComponent(reportId)}/versions/${encodeURIComponent(versionId)}`,
  );
}

export async function saveReportVersion(
  reportId: string,
  sections: ReportSectionData[],
  note?: string,
): Promise<ReportVersionDetail> {
  return request<ReportVersionDetail>(`/pm/reports/${encodeURIComponent(reportId)}/versions`, {
    method: 'POST',
    body: { sections, ...(note?.trim() ? { note: note.trim() } : {}) },
  });
}

export async function publishReport(
  reportId: string,
  params: { note?: string; sections?: ReportSectionData[] } = {},
): Promise<ReportVersionDetail> {
  return request<ReportVersionDetail>(`/pm/reports/${encodeURIComponent(reportId)}/publish`, {
    method: 'POST',
    body: params,
  });
}

export async function generatePdf(
  reportId: string,
  versionId: string,
): Promise<ReportFileDto> {
  return request<ReportFileDto>(
    `/pm/reports/${encodeURIComponent(reportId)}/versions/${encodeURIComponent(versionId)}/pdf`,
    { method: 'POST' },
  );
}

/** The signed-in user's own live report: skill result, course and assessment results, XP and level. */
export async function getMyLiveReport(): Promise<MyLiveReport> {
  return request<MyLiveReport>('/me/reports/live');
}

/** The versions a PM published for the signed-in user, newest first. Never a draft. */
export async function listMyPublishedReports(): Promise<MyPublishedReportList> {
  return request<MyPublishedReportList>('/me/reports/published');
}

/** One published version of the signed-in user's own report (read only). */
export async function getMyPublishedReport(versionId: string): Promise<MyPublishedReport> {
  return request<MyPublishedReport>(`/me/reports/published/${encodeURIComponent(versionId)}`);
}
