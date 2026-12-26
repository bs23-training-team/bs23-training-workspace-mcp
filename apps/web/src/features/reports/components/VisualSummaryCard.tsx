'use client';

import type { ReportDailyLatePoint, ReportVisualSummary } from '../types';

interface VisualSummaryCardProps {
  summary: ReportVisualSummary | null;
}

function summarizeLatePoints(points: ReportDailyLatePoint[]) {
  let totalMinutes = 0;
  let lateCount = 0;
  for (const p of points) {
    if (p.lateMinutes !== null && p.lateMinutes > 0) {
      totalMinutes += p.lateMinutes;
      lateCount += 1;
    }
  }
  return { totalMinutes, lateCount };
}

function LateMiniChart({ title, points }: { title: string; points: ReportDailyLatePoint[] }) {
  if (points.length === 0) return null;
  const maxMinutes = Math.max(15, ...points.map((p) => p.lateMinutes ?? 0));

  return (
    <div className="bg-gray-50 border border-gray-100 rounded-md p-3 space-y-2">
      <div className="flex items-center justify-between text-[11px] text-gray-600">
        <span className="font-medium">{title}</span>
        <span>{points.length} record{points.length === 1 ? '' : 's'}</span>
      </div>
      <div className="flex items-end gap-1 h-12">
        {points.slice(-14).map((point) => {
          const mins = point.lateMinutes;
          const heightPct = mins === null ? 25 : Math.max(12, Math.round((mins / maxMinutes) * 100));
          const barClass =
            mins === null
              ? 'bg-gray-300'
              : mins > 0
                ? 'bg-amber-500'
                : 'bg-emerald-500';
          const label =
            mins === null
              ? `${point.date}: report pending`
              : `${point.date}: ${mins}m late`;
          return (
            <div
              key={`${title}-${point.date}`}
              title={label}
              className="flex-1 flex flex-col justify-end h-full min-w-[4px]"
            >
              <div className={`w-full rounded-t ${barClass}`} style={{ height: `${heightPct}%` }} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function VisualSummaryCard({ summary }: VisualSummaryCardProps) {
  if (!summary) return null;

  const office = summarizeLatePoints(summary.officeLateMinutes);
  const meeting = summarizeLatePoints(summary.meetingLateMinutes);

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-5 shadow-sm space-y-4 print:shadow-none print:break-inside-avoid">
      <div className="flex items-center justify-between border-b border-gray-100 pb-3">
        <h2 className="text-base font-semibold text-gray-900">Training Progress & Visual Summary</h2>
        <span className="text-xs text-gray-400">Live Calculated Metrics</span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {/* Content Completion */}
        <div className="bg-blue-50 border border-blue-100 rounded-lg p-3">
          <p className="text-xs font-medium text-blue-700">Content Completion</p>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-blue-900">
              {summary.contentCompletionPct}%
            </span>
          </div>
          <div className="w-full bg-blue-200 h-1.5 rounded-full mt-2 overflow-hidden">
            <div
              className="bg-blue-600 h-1.5 rounded-full"
              style={{ width: `${Math.min(100, Math.max(0, summary.contentCompletionPct))}%` }}
            />
          </div>
        </div>

        {/* Modules mastered */}
        <div className="bg-emerald-50 border border-emerald-100 rounded-lg p-3">
          <p className="text-xs font-medium text-emerald-700">Modules mastered %</p>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-emerald-900">
              {summary.modulesMasteredPct}%
            </span>
          </div>
          <div className="w-full bg-emerald-200 h-1.5 rounded-full mt-2 overflow-hidden">
            <div
              className="bg-emerald-600 h-1.5 rounded-full"
              style={{ width: `${Math.min(100, Math.max(0, summary.modulesMasteredPct))}%` }}
            />
          </div>
        </div>

        {/* Assessment Average */}
        <div className="bg-purple-50 border border-purple-100 rounded-lg p-3">
          <p className="text-xs font-medium text-purple-700">Assessment Average</p>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-purple-900">
              {summary.assessmentAveragePct !== null ? `${summary.assessmentAveragePct}%` : 'N/A'}
            </span>
            <span className="text-xs text-purple-500">
              ({summary.finalResultsCount} final exam{summary.finalResultsCount === 1 ? '' : 's'})
            </span>
          </div>
          <p className="text-[10px] text-purple-600 mt-2">Finalised results only</p>
        </div>

        {/* Sprint On-Time Rate */}
        <div className="bg-amber-50 border border-amber-100 rounded-lg p-3">
          <p className="text-xs font-medium text-amber-700">Sprint On-Time</p>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-amber-900">
              {summary.sprintOnTimeRatePct !== null ? `${summary.sprintOnTimeRatePct}%` : 'N/A'}
            </span>
          </div>
          <p className="text-[10px] text-amber-600 mt-2">Daily tasks delivered on time</p>
        </div>

        {/* Attendance Punctuality */}
        <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
          <p className="text-xs font-medium text-gray-700">Late Delays</p>
          <div className="mt-1 space-y-0.5 text-xs text-gray-800">
            <div>
              Office: <span className="font-semibold">{office.totalMinutes}m</span>{' '}
              <span className="text-gray-500 text-[10px]">
                ({office.lateCount} day{office.lateCount === 1 ? '' : 's'})
              </span>
            </div>
            <div>
              Teams: <span className="font-semibold">{meeting.totalMinutes}m</span>{' '}
              <span className="text-gray-500 text-[10px]">
                ({meeting.lateCount} meeting{meeting.lateCount === 1 ? '' : 's'})
              </span>
            </div>
          </div>
          <p className="text-[10px] text-gray-500 mt-1">Missing ERP is not an absence</p>
        </div>
      </div>

      {(summary.officeLateMinutes.length > 0 || summary.meetingLateMinutes.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <LateMiniChart title="Office Late Minutes (Daily)" points={summary.officeLateMinutes} />
          <LateMiniChart title="Teams Meeting Late Minutes" points={summary.meetingLateMinutes} />
        </div>
      )}
    </div>
  );
}
