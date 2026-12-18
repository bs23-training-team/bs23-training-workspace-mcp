"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { AssessmentOverview, AssessmentStage, IntegrityLevel } from "@bs23/contracts";
import { Badge, Card, EmptyState, ErrorState, Input, Loading, Pagination, Select, Table, Td } from "@/components/ui/ui";
import { api, assessmentError, pmIntakeUrl } from "../api";
import { formatScore, formatWhen, INTEGRITY_FILTERS, INTEGRITY_NOTE, integrityBadge, integrityCountsText, stageLabel, stageTone, taskStateLabel, TRACKER_STAGES } from "../tracker-stage";

export type TrackerFilters = { stage: AssessmentStage | ""; integrity: Exclude<IntegrityLevel, "CLEAR"> | ""; search: string; page: number };
export type TrackerData = { loading: true } | { error: string } | { overview: AssessmentOverview };

/** The table and its filters, without any fetching: the container below feeds it. */
export function TrackerView({ data, filters, onFilters, onRetry }: {
  data: TrackerData;
  filters: TrackerFilters;
  onFilters: (next: Partial<TrackerFilters>) => void;
  onRetry?: () => void;
}) {
  const overview = "overview" in data ? data.overview : undefined;
  const pages = overview ? Math.max(1, Math.ceil(overview.total / overview.pageSize)) : 1;
  return <Card title="Assessment tracker" description="Where every trainee stands in the Skill Assessment.">
    <div className="mb-3 flex flex-wrap gap-3">
      <label className="text-sm">
        <span className="mr-2 text-muted">Search</span>
        <Input type="search" aria-label="Search by name" placeholder="Trainee name" value={filters.search}
          onChange={event => onFilters({ search: event.target.value, page: 1 })} />
      </label>
      <label className="text-sm">
        <span className="mr-2 text-muted">Stage</span>
        <Select aria-label="Filter by stage" value={filters.stage}
          onChange={event => onFilters({ stage: event.target.value as AssessmentStage | "", page: 1 })}>
          <option value="">All stages</option>
          {TRACKER_STAGES.map(stage => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
        </Select>
      </label>
      <label className="text-sm">
        <span className="mr-2 text-muted">Integrity</span>
        <Select aria-label="Filter by integrity" value={filters.integrity}
          onChange={event => onFilters({ integrity: event.target.value as TrackerFilters["integrity"], page: 1 })}>
          <option value="">All</option>
          {INTEGRITY_FILTERS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </Select>
      </label>
    </div>
    {"loading" in data && <Loading label="Loading tracker…" />}
    {"error" in data && <ErrorState message={data.error} onRetry={onRetry} />}
    {overview && overview.items.length === 0 && <EmptyState title="No trainees match"
      description={filters.stage || filters.integrity || filters.search ? "Change the filters or the name to see more trainees." : "No trainee has been added yet."} />}
    {overview && overview.items.length > 0 && <Table head={["Trainee", "Stage", "Questions set at", "Started at", "Submitted at", "Score", "Integrity"]}>
      {overview.items.map(row => <tr key={row.userId}>
        <Td>{row.versionId
          ? <Link className="text-brand-700 underline" href={pmIntakeUrl(row.versionId)}>{row.name}</Link>
          : row.name}</Td>
        <Td><Badge tone={stageTone(row.stage)}>{stageLabel(row.stage)}</Badge>
          {taskStateLabel(row.taskState) && <p className={row.taskState === "WAITING_FOR_PM" ? "mt-1 text-xs text-red-700" : "mt-1 text-xs text-muted"}>{taskStateLabel(row.taskState)}</p>}</Td>
        <Td>{formatWhen(row.questionsGeneratedAt)}</Td>
        <Td>{formatWhen(row.startedAt)}</Td>
        <Td>{formatWhen(row.submittedAt)}</Td>
        <Td>{formatScore(row.marksObtained, row.totalMarks)}</Td>
        <Td>{row.integrity ? <>
          <Badge tone={integrityBadge(row.integrity.level).tone}>{integrityBadge(row.integrity.level).label}</Badge>
          {integrityCountsText(row.integrity) && <p className="mt-1 text-xs text-muted">{integrityCountsText(row.integrity)}</p>}
        </> : "—"}</Td>
      </tr>)}
    </Table>}
    {overview && overview.items.length > 0 && <p className="mt-2 text-sm text-muted">{INTEGRITY_NOTE}</p>}
    {overview?.capped && <p className="mt-2 text-sm text-muted">Only the first trainees by name are shown. Search by name to find the others.</p>}
    {overview && <Pagination page={overview.page} pages={pages} onChange={page => onFilters({ page })} />}
  </Card>;
}

function query(filters: TrackerFilters) {
  const params = new URLSearchParams({ page: String(filters.page) });
  if (filters.stage) params.set("stage", filters.stage);
  if (filters.integrity) params.set("integrity", filters.integrity);
  if (filters.search.trim()) params.set("search", filters.search.trim());
  return `assessment/overview?${params}`;
}

export function AssessmentTracker() {
  const [filters, setFilters] = useState<TrackerFilters>({ stage: "", integrity: "", search: "", page: 1 });
  const [search, setSearch] = useState(filters.search);
  const [loaded, setLoaded] = useState<{ key: string; data: TrackerData }>();
  const [attempt, setAttempt] = useState(0);
  const path = query({ ...filters, search });
  const key = `${path}#${attempt}`;

  useEffect(() => {
    const timer = setTimeout(() => setSearch(filters.search), 300);
    return () => clearTimeout(timer);
  }, [filters.search]);

  useEffect(() => {
    let active = true;
    api<AssessmentOverview>(path)
      .then(overview => { if (active) setLoaded({ key, data: { overview } }); })
      .catch(cause => { if (active) setLoaded({ key, data: { error: assessmentError(cause) } }); });
    return () => { active = false; };
  }, [path, key]);

  const data: TrackerData = loaded?.key === key ? loaded.data : { loading: true };
  return <TrackerView data={data} filters={filters} onRetry={() => setAttempt(count => count + 1)}
    onFilters={next => setFilters(current => ({ ...current, ...next }))} />;
}
