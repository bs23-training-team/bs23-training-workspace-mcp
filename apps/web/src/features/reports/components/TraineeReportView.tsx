'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import type { MyLiveReport, MyPublishedReport, MyPublishedReportList, MyPublishedReportSummary, ReportPeriodType } from '../types';
import { getMyLiveReport, getMyPublishedReport, listMyPublishedReports } from '../api';
import { ReportSectionItem } from './ReportSectionItem';

const PERIOD_LABEL: Record<ReportPeriodType, string> = { WEEKLY: 'Weekly', BIWEEKLY: 'Bi-weekly', MONTHLY: 'Monthly', FULL: 'Full period' };
const day = (iso: string) => iso.slice(0, 10);

/** Reads once when the component is drawn; a changed `key` on the component reads again. Messages are the API's. */
function useRead<T>(read: () => Promise<T>, failure: string) {
  const [state, setState] = useState<{ data: T | null; error: string | null; settled: boolean }>({ data: null, error: null, settled: false });
  useEffect(() => {
    let active = true;
    read()
      .then((data) => {
        if (active) setState({ data, error: null, settled: true });
      })
      .catch((err: unknown) => {
        if (active) setState({ data: null, error: err instanceof Error ? err.message : failure, settled: true });
      });
    return () => {
      active = false;
    };
    // `read` and `failure` never change for a given component: it is drawn again with a new `key` instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return state;
}

function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="no-print border border-gray-300 hover:bg-gray-50 text-gray-700 text-xs font-semibold px-3 py-1.5 rounded transition-colors"
    >
      Print / Save PDF
    </button>
  );
}

function Banner({ title, subtitle, printable }: { title: string; subtitle: string; printable: boolean }) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-5 shadow-sm flex flex-wrap items-center justify-between gap-4 print:shadow-none">
      <div>
        <h1 className="text-xl font-bold text-gray-900">{title}</h1>
        <p className="text-sm text-gray-500">{subtitle}</p>
      </div>
      {printable && <PrintButton />}
    </div>
  );
}

function Problem({ message }: { message: string }) {
  return <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded">{message}</div>;
}

function Loading({ what }: { what: string }) {
  return <div className="p-8 text-center text-sm text-gray-500 bg-white rounded-lg border border-gray-100">Loading {what}...</div>;
}

/** The user's own live report: only their own data, as it is today. No drafts. */
function LiveReport() {
  const { data: report, error, settled } = useRead<MyLiveReport>(getMyLiveReport, 'Failed to load your report.');
  return (
    <>
      <Banner
        title="My Report"
        subtitle={report ? `Your skill result, course results and XP · ${report.periodStart} to ${report.periodEnd}` : 'Your skill result, course results and XP.'}
        printable={!!report}
      />
      {error && <Problem message={error} />}
      {!settled && <Loading what="your report" />}
      {report && (
        <main className="space-y-6">
          {report.sections.map((section, idx) => (
            <ReportSectionItem key={section.name} sectionIndex={idx} section={section} isEditable={false} showPmNote={false} />
          ))}
        </main>
      )}
    </>
  );
}

/** One version a PM published for the user, read only. The PM's notes in it are part of what was published. */
function PublishedReport({ versionId }: { versionId: string }) {
  const { data: report, error, settled } = useRead<MyPublishedReport>(() => getMyPublishedReport(versionId), 'Failed to load this report.');
  return (
    <>
      <Banner
        title={report ? `${PERIOD_LABEL[report.periodType]} report, version ${report.version}` : 'Published report'}
        subtitle={
          report
            ? `${report.periodStart} to ${report.periodEnd} · published ${day(report.publishedAt)}${report.publishedByName ? ` by ${report.publishedByName}` : ''}`
            : 'A report your PM published.'
        }
        printable={!!report}
      />
      {error && <Problem message={error} />}
      {!settled && <Loading what="the report" />}
      {report && (
        <main className="space-y-6">
          {report.sections.map((section, idx) => (
            <ReportSectionItem key={section.name} sectionIndex={idx} section={section} isEditable={false} showPmNote />
          ))}
        </main>
      )}
    </>
  );
}

function PublishedList({ openId }: { openId: string | null }) {
  const { data, error, settled } = useRead<MyPublishedReportList>(listMyPublishedReports, 'Failed to load your published reports.');
  const item = (v: MyPublishedReportSummary) => (
    <li key={v.versionId}>
      <Link
        href={`/trainee/reports?version=${encodeURIComponent(v.versionId)}`}
        aria-current={v.versionId === openId ? 'page' : undefined}
        className={`block rounded border px-3 py-2 text-sm ${v.versionId === openId ? 'border-blue-300 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}`}
      >
        <span className="font-medium text-gray-900">
          {PERIOD_LABEL[v.periodType]} · version {v.version}
        </span>
        <span className="block text-xs text-gray-500">
          {v.periodStart} to {v.periodEnd}
        </span>
        <span className="block text-xs text-gray-500">Published {day(v.publishedAt)}</span>
      </Link>
    </li>
  );
  return (
    <section aria-label="Published reports" className="bg-white border border-gray-200 rounded-lg p-4 shadow-sm space-y-3">
      <h2 className="text-sm font-semibold text-gray-900">Published reports</h2>
      <Link
        href="/trainee/reports"
        aria-current={openId === null ? 'page' : undefined}
        className={`block rounded border px-3 py-2 text-sm font-medium ${openId === null ? 'border-blue-300 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}`}
      >
        Live report (today)
      </Link>
      {error && <Problem message={error} />}
      {!settled && <p className="text-xs text-gray-500">Loading...</p>}
      {data && data.items.length === 0 && <p className="text-xs text-gray-500">Your PM has not published a report for you yet.</p>}
      {data && data.items.length > 0 && <ul className="space-y-2">{data.items.map(item)}</ul>}
    </section>
  );
}

function TraineeReports() {
  // `?version=<id>` (the "Report published" notice in the bell) opens that published version. The address is read with useSearchParams,
  // not window.location: after a click in the app the address of the page is not changed yet while the page is first drawn.
  const versionId = useSearchParams().get('version');
  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] print:block print:max-w-none print:p-0">
      <div className="space-y-6 min-w-0">
        {/* A new key reads the report again: the live one or the version that was clicked. */}
        {versionId ? <PublishedReport key={versionId} versionId={versionId} /> : <LiveReport key="live" />}
      </div>
      <aside className="no-print lg:row-start-1 lg:col-start-2">
        <PublishedList openId={versionId} />
      </aside>
    </div>
  );
}

/**
 * The user's own report page: the live report (their skill result, course and assessment results, XP and level, as they are today)
 * and, beside it, the versions their PM published, each one read only and printable with the browser's "Save as PDF".
 * No drafts: a version nobody published is never here.
 */
export function TraineeReportView() {
  return (
    <Suspense fallback={<Loading what="your report" />}>
      <TraineeReports />
    </Suspense>
  );
}
