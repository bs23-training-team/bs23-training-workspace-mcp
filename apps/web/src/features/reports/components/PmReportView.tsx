'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PmReportResponse,
  ReportPeriodType,
  ReportSectionData,
  UserListItem,
} from '../types';
import {
  generatePdf,
  getPmReport,
  getReportVersion,
  listManagedUsers,
  prepareReport,
  publishReport,
  saveReportVersion,
} from '../api';
import { ReportHeader } from './ReportHeader';
import { VisualSummaryCard } from './VisualSummaryCard';
import { ReportSectionItem } from './ReportSectionItem';
import { SectionNav } from './SectionNav';
import {
  canRequestReport,
  pickSelectedUser,
  pmReportScreen,
  type UsersStatus,
} from '../userSelection';

const PERIOD_LABELS: Record<ReportPeriodType, string> = {
  WEEKLY: 'Weekly',
  BIWEEKLY: 'Bi-Weekly',
  MONTHLY: 'Monthly',
  FULL: 'Full Period',
};

function sanitizePdfTitlePart(value: string): string {
  return value
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildReportPdfDocumentTitle(params: {
  traineeName: string;
  periodType: ReportPeriodType;
  periodStart: string;
  periodEnd: string;
}): string {
  const safeName = sanitizePdfTitlePart(params.traineeName) || 'Trainee';
  const periodLabel = PERIOD_LABELS[params.periodType] ?? params.periodType;
  return `${safeName} - ${periodLabel} Report (${params.periodStart} to ${params.periodEnd})`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysAgoIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function PmReportView() {
  const [users, setUsers] = useState<UserListItem[]>([]);
  const [userId, setUserId] = useState('');
  const [usersStatus, setUsersStatus] = useState<UsersStatus>('loading');
  const [periodType, setPeriodType] = useState<ReportPeriodType>('WEEKLY');
  const [periodStart, setPeriodStart] = useState(() => daysAgoIso(6));
  const [periodEnd, setPeriodEnd] = useState(() => todayIso());

  const [manualLoading, setManualLoading] = useState(false);
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [versionLoading, setVersionLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [pdfGenerating, setPdfGenerating] = useState(false);
  const [versionNote, setVersionNote] = useState('');
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [reportData, setReportData] = useState<PmReportResponse | null>(null);
  const [currentSections, setCurrentSections] = useState<ReportSectionData[]>([]);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const originalTitleRef = useRef<string | null>(null);

  const queryKey = `${userId}|${periodType}|${periodStart}|${periodEnd}`;
  const loading = manualLoading || (Boolean(userId.trim()) && settledKey !== queryKey);
  const selectedUser = users.find((u) => u.userId === userId);
  const resolvedPeriodStart = reportData?.period.periodStart ?? periodStart;
  const resolvedPeriodEnd = reportData?.period.periodEnd ?? periodEnd;
  const activeTraineeName =
    reportData?.user.userId === userId
      ? reportData.user.name
      : selectedUser?.name ?? '';
  const reportDocumentTitle = activeTraineeName
    ? buildReportPdfDocumentTitle({
        traineeName: activeTraineeName,
        periodType,
        periodStart: resolvedPeriodStart,
        periodEnd: resolvedPeriodEnd,
      })
    : null;

  useEffect(() => {
    if (originalTitleRef.current === null) {
      originalTitleRef.current = document.title;
    }
    if (reportDocumentTitle) {
      document.title = reportDocumentTitle;
    } else if (originalTitleRef.current !== null) {
      document.title = originalTitleRef.current;
    }
    return () => {
      if (originalTitleRef.current !== null) {
        document.title = originalTitleRef.current;
      }
    };
  }, [reportDocumentTitle]);

  useEffect(() => {
    let active = true;
    listManagedUsers()
      .then((managed) => {
        if (!active) return;
        setUsers(managed);
        setUserId((prev) => pickSelectedUser(managed, prev));
        setUsersStatus('ready');
      })
      .catch(() => {
        if (active) setUsersStatus('error');
      });
    return () => {
      active = false;
    };
  }, []);

  const fetchCurrentReport = useCallback(async () => {
    if (!canRequestReport(userId)) return;
    setManualLoading(true);
    setStatusMessage(null);
    try {
      const data = await getPmReport({
        userId,
        periodType,
        periodStart,
        periodEnd,
      });
      setReportData(data);
      setSelectedVersionId(null);
      setCurrentSections(data.report?.sections ?? data.liveSections);
    } catch (err: unknown) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to fetch report.',
      });
    } finally {
      setSettledKey(queryKey);
      setManualLoading(false);
    }
  }, [userId, periodType, periodStart, periodEnd, queryKey]);

  useEffect(() => {
    if (!canRequestReport(userId)) return;
    let active = true;

    getPmReport({
      userId,
      periodType,
      periodStart,
      periodEnd,
    })
      .then((data) => {
        if (!active) return;
        setReportData(data);
        setSelectedVersionId(null);
        setCurrentSections(data.report?.sections ?? data.liveSections);
        setStatusMessage(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setStatusMessage({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to fetch report.',
        });
      })
      .finally(() => {
        if (active) setSettledKey(queryKey);
      });

    return () => {
      active = false;
    };
  }, [userId, periodType, periodStart, periodEnd, queryKey]);

  const handleSelectVersion = async (versionId: string | null) => {
    setSelectedVersionId(versionId);
    setStatusMessage(null);
    if (!versionId) {
      if (reportData) {
        setCurrentSections(reportData.report?.sections ?? reportData.liveSections);
      }
      return;
    }

    const reportId = reportData?.report?.id;
    if (!reportId) return;

    setVersionLoading(true);
    try {
      const detail = await getReportVersion(reportId, versionId);
      setCurrentSections(detail.sections);
    } catch (err: unknown) {
      setSelectedVersionId(null);
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load selected report version.',
      });
    } finally {
      setVersionLoading(false);
    }
  };

  const handleResetToLive = () => {
    if (!reportData) return;
    setCurrentSections(reportData.liveSections);
    setStatusMessage({
      type: 'success',
      text: 'Loaded fresh live metrics into the working copy. Save Draft or Publish to persist.',
    });
  };

  const handleNoteChange = (index: number, newNote: string) => {
    setCurrentSections((prev) => {
      const copy = [...prev];
      if (copy[index]) {
        copy[index] = { ...copy[index], pmNote: newNote };
      }
      return copy;
    });
  };

  const getOrCreateReportId = async (): Promise<string> => {
    if (!canRequestReport(userId)) throw new Error('Select a user first.');
    if (reportData?.report?.id) {
      return reportData.report.id;
    }
    const prep = await prepareReport({
      userId,
      periodType,
      periodStart,
      periodEnd,
    });
    return prep.id;
  };

  const handleSaveDraft = async () => {
    setSaving(true);
    setStatusMessage(null);
    try {
      const reportId = await getOrCreateReportId();
      await saveReportVersion(reportId, currentSections, versionNote || undefined);
      setVersionNote('');
      setStatusMessage({ type: 'success', text: 'New draft version saved successfully.' });
      await fetchCurrentReport();
    } catch (err: unknown) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save draft.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    setStatusMessage(null);
    try {
      const reportId = await getOrCreateReportId();
      await publishReport(reportId, {
        sections: currentSections,
        ...(versionNote.trim() ? { note: versionNote.trim() } : {}),
      });
      setVersionNote('');
      setStatusMessage({
        type: 'success',
        text: 'Report published successfully and is now visible to the user.',
      });
      await fetchCurrentReport();
    } catch (err: unknown) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to publish report.',
      });
    } finally {
      setPublishing(false);
    }
  };

  const handleMakePdf = async () => {
    if (!reportData?.report?.id) {
      setStatusMessage({ type: 'error', text: 'Please save a version first before generating PDF.' });
      return;
    }
    const versionId = selectedVersionId ?? reportData.versions[0]?.id;
    if (!versionId) {
      setStatusMessage({ type: 'error', text: 'No saved version available to generate PDF.' });
      return;
    }
    setPdfGenerating(true);
    setStatusMessage(null);
    try {
      const pdf = await generatePdf(reportData.report.id, versionId);
      setStatusMessage({
        type: 'success',
        text: `PDF generated: ${pdf.filePath}. Ready for export.`,
      });
      document.title =
        reportDocumentTitle ??
        buildReportPdfDocumentTitle({
          traineeName: reportData.user.name || selectedUser?.name || reportData.user.userId,
          periodType,
          periodStart: resolvedPeriodStart,
          periodEnd: resolvedPeriodEnd,
        });
      window.print();
    } catch (err: unknown) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'PDF generation failed.',
      });
    } finally {
      setPdfGenerating(false);
    }
  };

  const isReadOnly = selectedVersionId !== null;
  const screen = pmReportScreen(usersStatus, users);
  const hasUser = canRequestReport(userId);

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6 print:max-w-none print:p-0">
      {/* Header & Filters */}
      <ReportHeader
        users={users}
        userId={userId}
        onUserIdChange={setUserId}
        periodType={periodType}
        onPeriodTypeChange={setPeriodType}
        periodStart={periodType === 'FULL' ? resolvedPeriodStart : periodStart}
        periodEnd={periodType === 'FULL' ? resolvedPeriodEnd : periodEnd}
        onPeriodStartChange={setPeriodStart}
        onPeriodEndChange={setPeriodEnd}
        onLoadReport={fetchCurrentReport}
        versions={reportData?.versions ?? []}
        selectedVersionId={selectedVersionId}
        onSelectVersion={handleSelectVersion}
        userName={reportData?.user.name}
        inTrainingPeriod={reportData?.period.inTrainingPeriod}
        outsidePeriodReason={reportData?.period.outsidePeriodReason}
        isPmView={true}
        loading={loading || versionLoading}
        disabled={!hasUser}
      />

      {screen !== 'report' ? (
        <div
          role="status"
          className="no-print bg-white border border-gray-200 rounded-lg p-8 shadow-sm text-center text-sm text-gray-600"
        >
          {screen === 'loading' && 'Loading users...'}
          {screen === 'empty' && (
            <>
              <p className="font-semibold text-gray-900">No users yet</p>
              <p className="mt-1 text-xs text-gray-500">
                Users you manage will appear here, and you can then build their report.
              </p>
            </>
          )}
          {screen === 'error' && 'Could not load the user list. Reload the page to try again.'}
        </div>
      ) : (
      <>
      {/* Status banner */}
      {statusMessage && (
        <div
          className={`no-print p-3 rounded text-xs font-medium border ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* Version note, above the visual summary */}
      {!isReadOnly && (
        <div className="no-print bg-white border border-gray-200 rounded-lg p-4 shadow-sm flex flex-col sm:flex-row sm:items-center gap-3">
          <label htmlFor="report-version-note" className="text-xs font-medium text-gray-700 shrink-0">
            Version Note (optional):
          </label>
          <input
            id="report-version-note"
            type="text"
            value={versionNote}
            onChange={(e) => setVersionNote(e.target.value)}
            placeholder="e.g. Updated after LND review"
            className="flex-1 border border-gray-300 rounded px-3 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          {reportData?.report && (
            <button
              type="button"
              onClick={handleResetToLive}
              className="border border-gray-300 hover:bg-gray-50 text-gray-700 text-xs font-medium px-3 py-1.5 rounded transition-colors shrink-0"
            >
              Refresh Live Evidence
            </button>
          )}
        </div>
      )}

      {/* Actions (PDF, save draft, publish), right below the version note */}
      <div className="no-print bg-white border border-gray-200 rounded-lg p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-gray-500">
            {isReadOnly ? (
              <span className="text-amber-700 font-semibold">
                Viewing a saved version in read-only mode.
              </span>
            ) : (
              <span>
                Every save creates a new draft version. Publish makes it visible to the user.
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleMakePdf}
              disabled={pdfGenerating || !hasUser}
              className="border border-gray-300 hover:bg-gray-50 text-gray-700 text-xs font-semibold px-4 py-2 rounded transition-colors disabled:opacity-50"
            >
              {pdfGenerating ? 'Generating PDF...' : 'Make PDF'}
            </button>

            {!isReadOnly && (
              <>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={saving || !hasUser}
                  className="bg-gray-800 hover:bg-gray-900 text-white text-xs font-semibold px-4 py-2 rounded transition-colors disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Draft'}
                </button>

                <button
                  type="button"
                  onClick={handlePublish}
                  disabled={publishing || !hasUser}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold px-5 py-2 rounded transition-colors disabled:opacity-50"
                >
                  {publishing ? 'Publishing...' : 'Publish Report'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Visual Summary */}
      <VisualSummaryCard summary={reportData?.visualSummary ?? null} />

      {/* Main Body: 7 Sections & Sticky Index */}
      <div className="flex gap-6 items-start">
        <main className="flex-1 space-y-6">
          {currentSections.map((section, idx) => (
            <ReportSectionItem
              key={section.name}
              sectionIndex={idx}
              section={section}
              isEditable={!isReadOnly}
              onNoteChange={(newNote) => handleNoteChange(idx, newNote)}
            />
          ))}
        </main>

        {/* Section Navigation Index on the Right */}
        <SectionNav />
      </div>

      </>
      )}
    </div>
  );
}
