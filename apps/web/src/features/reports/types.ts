/**
 * Frontend types for E08 (Reports) feature.
 * Re-exports the canonical shared contracts from @bs23/contracts.
 */

export {
  REPORT_SECTION_NAMES,
  type MyLiveReport,
  type MyPublishedReport,
  type MyPublishedReportList,
  type MyPublishedReportSummary,
  type PmReportRecord,
  type PmReportResponse,
  type ReportDailyLatePoint,
  type ReportFileDto,
  type ReportPeriodTypeDto as ReportPeriodType,
  type ReportSectionData,
  type ReportSourceStatus as ReportLineSource,
  type ReportVersionDetail,
  type ReportVersionSummary,
  type ReportVisualSummary,
  type UserListItem,
  type UserListResponse,
} from '@bs23/contracts';
