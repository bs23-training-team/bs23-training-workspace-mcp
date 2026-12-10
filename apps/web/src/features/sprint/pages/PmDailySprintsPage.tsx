"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Save } from "lucide-react";
import type { SprintReportType, SprintSheetColumn, SprintSheetView } from "@bs23/contracts";
import { useUnsavedWarning } from "@/features/shell";
import { listWorkspaceTeams } from "@/features/directory/api";
import { ApiError } from "@/lib/api-client";
import { addSprintWeek as addSprintWeekApi, exportSheetXlsx, fetchReport, fetchSheet, fetchSprintWeeks, saveCell as saveCellApi } from "../api";
import { sprintErrorMessage, useSprintData } from "../hooks";
import { DS_DAY_COLS, ExcelSheet, dayBandLabel, weekTabLabel } from "../components/excel-sheet";
import { Alert, Button, Card, EmptyState, ErrorState, Field, Input, Loading, PageHeader, Select, Table, Td } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { addDays, formatDate, isWeekend, todayISO, weekStartOf } from "@/lib/utils";

/**
 * The PM's team sprint sheet (SRS 5.4, FR-DS-06).
 *
 * Everything comes from the API: the teams (`GET /directory/teams`), the sprint weeks
 * (`GET /pm/sprint/weeks`), the sheet (`GET /pm/sprint/weeks/:id/sheet`), the cell edits
 * (`PUT /pm/sprint/cells`) and the reports (`GET /pm/sprint/reports`).
 *
 * The rules live in the API: a sprint week starts on a Monday (422 otherwise), a cell that
 * somebody else changed is refused with 409 `CELL_CONFLICT` (the dialog below shows it), and a
 * team of another workspace answers 403. The screen only asks and shows.
 */

type Key = string; // `${userId}|${date}|${column}`
type ReportKind = SprintReportType;
const REPORT_LABEL: Record<ReportKind, string> = { daily: "Daily", weekly: "Weekly", biweekly: "Bi-weekly", monthly: "Monthly" };

/** A cell the editor has changed but not saved yet. */
interface DirtyCell {
  value: string;
  /** The version the editor last saw: the optimistic lock the API checks. */
  version: number;
}

/**
 * A cell somebody else changed while the PM was editing it.
 *
 * `currentVersion` is the version the API has now. Keeping the PM's version means writing over
 * that version, so the API must be asked with it — the version the editor saw is stale by
 * definition when there is a conflict.
 */
interface CellConflict {
  key: Key;
  mine: string;
  theirs: string;
  currentVersion: number;
}

/**
 * The conflict of a refused write, read out of the error of the API.
 *
 * The API answers a refused write with 409 `CELL_CONFLICT` and the details of the cell as it
 * is now: `currentValue` and `currentVersion`. The version is `null` only in the rare race
 * where the cell was changed between the check and the write; then the version of the sheet on
 * screen is the best answer, and a wrong one only means another conflict.
 */
function conflictFromError(error: ApiError, key: Key, mine: string, fallbackVersion: number): CellConflict {
  const version = error.details?.currentVersion;
  return {
    key,
    mine,
    theirs: String(error.details?.currentValue ?? ""),
    currentVersion: typeof version === "number" ? version : fallbackVersion,
  };
}

export default function DailySprintsPage() {
  const toast = useToast();
  const today = todayISO();
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [selectedWeekId, setSelectedWeekId] = useState<string | null>(null);
  const [dirty, setDirty] = useState<Record<Key, DirtyCell>>({});
  const [conflict, setConflict] = useState<CellConflict | null>(null);
  const [historyOf, setHistoryOf] = useState<{ userId: string; date: string; column: SprintSheetColumn } | null>(null);
  const [report, setReport] = useState<ReportKind | null>(null);
  const [reportDay, setReportDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  useUnsavedWarning(Object.keys(dirty).length > 0);

  // Every team of the workspace (E02's route). Any PM may work on any team's sheet.
  const teams = useSprintData(async () => {
    const result = await listWorkspaceTeams();
    if (!result.ok) throw new Error(result.error);
    return result.data;
  }, "Could not load the teams.");

  // The team the PM is looking at. Null means "the first team", so the choice is derived from
  // the list instead of being copied into state by an effect.
  const teamId = selectedTeamId ?? teams.data?.[0]?.id ?? "";

  // The sprint weeks of the chosen team.
  const weeks = useSprintData(() => (teamId ? fetchSprintWeeks(teamId) : Promise.resolve([])), "Could not load the sprint weeks.", teamId);

  // The week the PM is looking at. Null means "the first week of the team".
  const weekId = selectedWeekId ?? weeks.data?.[0]?.id ?? "";

  // The sheet of the chosen week.
  const sheet = useSprintData(() => (weekId ? fetchSheet(weekId) : Promise.resolve(null)), "Could not load the team sheet.", weekId);

  // The report the PM asked for.
  const reportData = useSprintData(
    () => (report ? fetchReport(report, reportDay, teamId || undefined) : Promise.resolve(null)),
    "Could not load the report.",
    report,
    reportDay,
    teamId,
  );

  // The current week: the one that was chosen, or the first one of the team.
  const currentWeek = useMemo(() => {
    const list = weeks.data ?? [];
    if (!list.length) return null;
    return list.find((w) => w.id === weekId) ?? list[0];
  }, [weeks.data, weekId]);

  const weekStart = currentWeek?.weekStart ?? weekStartOf(today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).filter((d) => !isWeekend(d));
  const teamName = currentWeek?.teamName ?? teams.data?.find((t) => t.id === teamId)?.name ?? "Team";

  /** The saved cell of a user and a day, as the API answered it. */
  const cellOf = (userId: string, date: string, column: SprintSheetColumn) => {
    const row = sheet.data?.rows.find((r) => r.userId === userId);
    const day = row?.days.find((d) => d.date === date);
    return day?.cells.find((c) => c.column === column);
  };

  const valueOf = (userId: string, date: string, column: SprintSheetColumn) => {
    const k = `${userId}|${date}|${column}`;
    const pending = dirty[k];
    if (pending) return pending.value;
    return cellOf(userId, date, column)?.value ?? "";
  };

  const edit = (userId: string, date: string, column: SprintSheetColumn, value: string) => {
    const k = `${userId}|${date}|${column}`;
    const version = dirty[k]?.version ?? cellOf(userId, date, column)?.version ?? 0;
    setDirty({ ...dirty, [k]: { value, version } });
  };

  const save = async () => {
    setBusy(true);
    setActionError("");
    const stillDirty: Record<Key, DirtyCell> = {};
    // A local flag, not the `conflict` state: the state is the value of the last render, so it
    // is still `null` while this save runs. The flag says what actually happened.
    let sawConflict = false;
    for (const [k, d] of Object.entries(dirty)) {
      const [userId, date, column] = k.split("|") as [string, string, SprintSheetColumn];
      try {
        await saveCellApi({ weekId, userId, date, column, value: d.value, expectedVersion: d.version });
      } catch (e) {
        // A conflict is not a failure to show: the API refused the write because somebody else
        // changed the cell. The dialog asks which version wins. Only `CELL_CONFLICT` is a
        // conflict; another error of the same status is a real failure.
        if (e instanceof ApiError && e.code === "CELL_CONFLICT") {
          sawConflict = true;
          // The edit stays dirty: the PM has not decided yet, so the value must not be lost.
          stillDirty[k] = d;
          setConflict(
            conflictFromError(e, k, d.value, cellOf(userId, date, column)?.version ?? d.version),
          );
        } else {
          stillDirty[k] = d;
          setActionError(sprintErrorMessage(e, "Could not save the cell."));
        }
      }
    }
    setDirty(stillDirty);
    setBusy(false);
    // The sheet is only reloaded and only reported as saved when nothing was refused. With a
    // conflict the sheet on screen is still the one the editor saw, so the edit is kept.
    if (!sawConflict && Object.keys(stillDirty).length === 0) {
      toast("Sheet saved. Each cell keeps its original author and edit history.");
      await sheet.reload();
    }
  };

  const resolve = async (keepMine: boolean) => {
    if (!conflict) return;
    const [userId, date, column] = conflict.key.split("|") as [string, string, SprintSheetColumn];
    setBusy(true);
    setActionError("");
    try {
      if (keepMine) {
        // Keep the PM's version: write it over the current one, with the version the API has
        // now. The version the editor saw is stale — that is why there is a conflict.
        await saveCellApi({
          weekId,
          userId,
          date,
          column,
          value: conflict.mine,
          expectedVersion: conflict.currentVersion,
        });
      }
      // The cell is settled: it is no longer an unsaved edit.
      const rest = { ...dirty };
      delete rest[conflict.key];
      setDirty(rest);
      setConflict(null);
      await sheet.reload();
    } catch (e) {
      // Somebody else changed the cell again between the conflict and this answer. The dialog
      // is updated with the conflict as it is now, so the PM decides with the right versions.
      if (e instanceof ApiError && e.code === "CELL_CONFLICT") {
        setConflict(
          conflictFromError(e, conflict.key, conflict.mine, cellOf(userId, date, column)?.version ?? conflict.currentVersion),
        );
      } else {
        // The conflict is not resolved yet: the edit stays dirty and the dialog stays open.
        setActionError(sprintErrorMessage(e, "Could not resolve the conflict."));
      }
    } finally {
      // The button is usable again in every case: a new conflict, another error, or a success.
      setBusy(false);
    }
  };

  const goto = (id: string) => {
    if (Object.keys(dirty).length && !confirm("You have unsaved edits. Leave this week without saving?")) return;
    setDirty({});
    // The conflict belongs to the week that is left behind.
    setConflict(null);
    setSelectedWeekId(id);
  };

  const addSprint = async () => {
    setBusy(true);
    setActionError("");
    try {
      // One more week after the team's latest one (or this week, for a team with none yet), so the
      // button always adds something new. The API still decides the Monday: anything else is 422.
      const starts = (weeks.data ?? []).map((w) => w.weekStart.slice(0, 10)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const latest = starts[starts.length - 1];
      const created = await addSprintWeekApi(teamId, latest ? addDays(latest, 7) : weekStartOf(today));
      setDirty({});
      await weeks.reload();
      setSelectedWeekId(created.id);
      toast(`Sprint added for the week of ${formatDate(created.weekStart)}.`);
    } catch (e) {
      setActionError(sprintErrorMessage(e, "Could not add the sprint week."));
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    setBusy(true);
    setActionError("");
    try {
      // The file is built by the API (P5), so the download and the screen cannot disagree.
      const blob = await exportSheetXlsx(weekId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${teamName.replace(/\s+/g, "_")}_DS_${weekStart}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setActionError(sprintErrorMessage(e, "Could not download the sheet."));
    } finally {
      setBusy(false);
    }
  };

  const dirtyCount = Object.keys(dirty).length;
  const weekList = weeks.data ?? [];
  const members = sheet.data?.rows ?? [];

  if (teams.loading) return <Loading label="Loading your teams…" />;
  if (teams.error) return <ErrorState message={teams.error} onRetry={() => void teams.reload()} />;

  return (
    <div>
      <PageHeader
        title="Daily Sprints"
        description="One shared sheet per team per week (Monday start)."
        actions={
          weekList.length > 0 ? (
            <>
              <Select
                aria-label="Report"
                className="w-40"
                value=""
                onChange={(e) => {
                  if (e.target.value) setReport(e.target.value as ReportKind);
                }}
              >
                <option value="">Report</option>
                {Object.entries(REPORT_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
              <Button variant="secondary" onClick={() => void download()} disabled={busy}>
                <Download className="h-4 w-4" /> Download XLSX
              </Button>
              <Button onClick={() => void save()} disabled={dirtyCount === 0 || busy}>
                <Save className="h-4 w-4" /> Save changes
              </Button>
            </>
          ) : undefined
        }
      />
      {actionError && (
        <div className="mb-4">
          <Alert tone="red">{actionError}</Alert>
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select aria-label="Team" value={teamId} onChange={(e) => { setDirty({}); setConflict(null); setSelectedWeekId(null); setSelectedTeamId(e.target.value); }} className="w-48">
          {(teams.data ?? []).map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="secondary" aria-label="Previous week" disabled={!weekList.some((w) => w.weekStart < weekStart)} onClick={() => { const previous = weekList.filter((w) => w.weekStart < weekStart).pop(); if (previous) goto(previous.id); }}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-48 text-center text-sm font-medium">Week of {formatDate(weekStart)}</span>
          <Button size="sm" variant="secondary" aria-label="Next week" disabled={!weekList.some((w) => w.weekStart > weekStart)} onClick={() => { const next = weekList.find((w) => w.weekStart > weekStart); if (next) goto(next.id); }}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <label className="flex items-center gap-2 whitespace-nowrap text-sm text-muted">
          Go to date
          <Input
            type="date"
            className="w-40"
            value={weekStart}
            onChange={(e) => {
              if (!e.target.value) return;
              const monday = weekStartOf(e.target.value);
              const match = weekList.find((w) => w.weekStart === monday);
              if (match) goto(match.id);
              else toast("There is no sprint week for that Monday yet. Use Add Sprint to create one.", "info");
            }}
          />
        </label>
      </div>

      {weeks.loading ? (
        <Loading label="Loading the sprint weeks…" />
      ) : weeks.error ? (
        <ErrorState message={weeks.error} onRetry={() => void weeks.reload()} />
      ) : weekList.length === 0 ? (
        <EmptyState
          title="No sprint for this team yet. Use Add Sprint to add the next week."
          action={
            <Button variant="secondary" onClick={() => void addSprint()} disabled={busy}>
              + Add Sprint
            </Button>
          }
        />
      ) : sheet.loading ? (
        <Loading label="Loading the team sheet…" />
      ) : sheet.error ? (
        <ErrorState message={sheet.error} onRetry={() => void sheet.reload()} />
      ) : members.length === 0 ? (
        <EmptyState title="No members in this team." />
      ) : (
        <>
          {dirtyCount > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
              {dirtyCount} unsaved cell(s)
              <div className="flex-1" />
              <Button size="sm" variant="secondary" onClick={() => setDirty({})}>
                Discard
              </Button>
              <Button size="sm" onClick={() => void save()} disabled={busy}>
                Save changes
              </Button>
            </div>
          )}
          <ExcelSheet
            teamName={teamName}
            members={members.map((m) => ({ userId: m.userId, name: m.name, traineeId: m.userId }))}
            days={days}
            weekStart={weekStart}
            today={today}
            stateOf={(userId, date, col) => ({
              value: valueOf(userId, date, col),
              stored: (cellOf(userId, date, col)?.source ?? "EMPTY") === "STORED",
              dirty: !!dirty[`${userId}|${date}|${col}`],
              disabled: false,
            })}
            onEdit={edit}
            onHistory={(userId, date, col) => setHistoryOf({ userId, date, column: col })}
            weekTabs={weekList.map((w) => ({ weekStart: w.weekStart, label: weekTabLabel(w.weekStart, addDays) }))}
            onSelectWeek={(ws) => { const match = weekList.find((w) => w.weekStart === ws); if (match) goto(match.id); }}
            onAddSprint={() => void addSprint()}
            rangeLabel={weekTabLabel(weekStart, addDays)}
            statusLabel={`${members.length} user${members.length === 1 ? "" : "s"}`}
          />
          <p className="mt-2 text-xs text-muted">Click a cell to edit it, then Save changes. Scroll horizontally to see every day.</p>
        </>
      )}

      <Dialog open={!!conflict} onClose={() => {}} title="Someone else edited this cell">
        {conflict && (
          <>
            <p className="text-sm text-muted">This cell was changed by somebody else while you were editing it. Both versions stay in the history.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-line p-3">
                <p className="text-xs font-medium text-muted">PM version (yours)</p>
                <p className="mt-1 whitespace-pre-wrap text-sm">{conflict.mine || "(empty)"}</p>
              </div>
              <div className="rounded-lg border border-line p-3">
                <p className="text-xs font-medium text-muted">Their version</p>
                <p className="mt-1 whitespace-pre-wrap text-sm">{conflict.theirs || "(empty)"}</p>
              </div>
            </div>
            <p className="mt-2 text-xs text-muted">
              The API holds version {conflict.currentVersion}. Keeping the PM version writes over it.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => void resolve(false)} disabled={busy}>
                Keep their version
              </Button>
              <Button onClick={() => void resolve(true)} disabled={busy}>
                Keep PM version
              </Button>
            </div>
          </>
        )}
      </Dialog>

      <Dialog open={!!historyOf} onClose={() => setHistoryOf(null)} title="Cell details">
        {historyOf && (() => {
          const cell = cellOf(historyOf.userId, historyOf.date, historyOf.column);
          const row = sheet.data?.rows.find((r) => r.userId === historyOf.userId);
          return (
            <>
              <p className="text-sm">
                Row: <strong>{row?.name ?? historyOf.userId}</strong> · {formatDate(historyOf.date)} · {historyOf.column}
              </p>
              <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm">{cell?.value || "(empty)"}</p>
              <p className="mt-3 text-xs text-muted">
                Source: {cell?.source ?? "EMPTY"} · version {cell?.version ?? 0}
                {cell?.authorPmId ? ` · written first by a PM` : ""}
                {cell?.authorUserId ? ` · written first by ${row?.name ?? cell.authorUserId}` : ""}
              </p>
              {cell?.pending && <Alert tone="amber">A task of this day is still waiting for its owner.</Alert>}
            </>
          );
        })()}
      </Dialog>

      <Dialog open={!!report} onClose={() => setReport(null)} title={report ? `${REPORT_LABEL[report]} DS report` : ""} wide>
        {report && (
          <>
            <Alert tone="blue">PM-only. Aggregated from the team sheet.</Alert>
            {report === "daily" && (
              <Field label="Day" htmlFor="rday">
                <Input id="rday" type="date" className="w-48" value={reportDay} onChange={(e) => e.target.value && setReportDay(e.target.value)} />
              </Field>
            )}
            {reportData.loading ? (
              <Loading label="Loading the report…" />
            ) : reportData.error ? (
              <ErrorState message={reportData.error} onRetry={() => void reportData.reload()} />
            ) : !reportData.data ? (
              <EmptyState title="No report for this period." />
            ) : (
              <>
                <p className="text-sm text-muted">
                  {formatDate(reportData.data.from)} – {formatDate(reportData.data.to)}
                </p>
                <Table head={["User", "Days reported", "Hours planned", "Hours actual", "Blockers"]}>
                  {reportData.data.rows.map((r) => (
                    <tr key={r.userId}>
                      <Td className="font-medium">{r.name}</Td>
                      <Td>
                        {r.submittedDays.value === null ? "—" : `${r.submittedDays.value}/${r.onTimeDays.value ?? 0} on time`}
                      </Td>
                      <Td>{r.plannedHours.value === null ? "—" : r.plannedHours.value}</Td>
                      <Td>{r.actualHours.value === null ? "—" : r.actualHours.value}</Td>
                      <Td className="max-w-sm whitespace-normal text-red-700">{r.blockers.join("; ") || <span className="text-muted">None</span>}</Td>
                    </tr>
                  ))}
                </Table>
              </>
            )}
          </>
        )}
      </Dialog>

      {!teams.data?.length && (
        <Card>
          <EmptyState title="Create a team first" description="Daily sprint sheets are per team." />
        </Card>
      )}
    </div>
  );
}

/** The day columns of the sheet, in the order the API answers them. */
export const SHEET_DAY_COLUMNS = DS_DAY_COLS.map((c) => c.col);

/** The band label of a day, used by the XLSX header of the API's export. */
export const SHEET_DAY_LABEL = dayBandLabel;

/** The sheet view type, for the callers that need it. */
export type PmSheetView = SprintSheetView;
