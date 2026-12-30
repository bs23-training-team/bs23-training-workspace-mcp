"use client";

import { useCallback, useEffect, useState } from "react";
import type { CentralRndValuesResponse, Position, UserListItem, UserListResponse, UserProfileResponse, UserProgressSummary, UserResource } from "@bs23/contracts";
import { Search } from "lucide-react";
import { TeamsTab } from "../components/teams-tab";
import { type ProgressCellState } from "../components/user-progress-cells";
import { ArchiveUserDialog } from "../components/archive-user-dialog";
import { BillingDialog } from "../components/billing-dialog";
import { EditUserDialog } from "../components/edit-user-dialog";
import { type RowAction } from "../components/row-actions-menu";
import { UploadUsersDialog } from "../components/upload-users-dialog";
import { UsersPageActions } from "../components/users-page-actions";
import { UsersTable } from "../components/users-table";
import { createTeam, exportUsers, getCentralRndValues, getUserProfile, listWorkspaceTeams, listSkills, listUserSummaries, listUsers, type ApiTeam } from "../api";
import { CENTRAL_RND_FILTER, DEFAULT_SORT, type SortState } from "../central-rnd";
import { EXPORT_WIDTHS, exportSheet } from "../export-sheet";
import { Button, EmptyState, Field, Input, PageHeader, Pagination, Select, Tabs } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { POSITION_LABEL, RESOURCE_LABEL, todayISO } from "@/lib/utils";

const PAGE_SIZE = 20;

// The "Users" table shows what the directory API owns, plus three columns that belong to other modules (course
// progress, attendance this month, the sprint of the last two weeks). Those come from one batched dashboard call for the
// users on the page, so a slow or failed call never blocks the table.
export default function AllUsersPage() {
  const toast = useToast();
  const [tab, setTab] = useState<"trainees" | "teams">("trainees");
  const [q, setQ] = useState("");
  // The search box is sent to the API only after a short pause in typing.
  const [search, setSearch] = useState("");
  const [pos, setPos] = useState("");
  const [resource, setResource] = useState("");
  const [skill, setSkill] = useState("");
  // The Central R&D view: shown while the Resources filter is Central RND. Its filters, order and menu live only there.
  const [billType, setBillType] = useState("");
  const [sbu, setSbu] = useState("");
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const [values, setValues] = useState<CentralRndValuesResponse>({ billTypes: [], sbus: [] });
  const [action, setAction] = useState<{ kind: "edit"; profile: UserProfileResponse } | { kind: "archive"; user: UserListItem } | { kind: "billing"; user: UserListItem } | null>(null);
  const central = resource === CENTRAL_RND_FILTER;
  const [page, setPage] = useState(1);

  // The last answer of the API. It stays while the next one is loading, and `key` says which read it belongs to.
  const [answer, setAnswer] = useState<{ key: string; users: UserListResponse | null; error: string }>({ key: "", users: null, error: "" });
  const [reloadKey, setReloadKey] = useState(0);
  const readKey = `${search}|${pos}|${resource}|${skill}|${billType}|${sbu}|${sort.sort}|${sort.dir}|${page}|${reloadKey}`;
  const loadingUsers = answer.key !== readKey;
  const users = answer.users;
  const usersError = loadingUsers ? "" : answer.error;
  const [skills, setSkills] = useState<string[]>([]);

  // The progress figures of the users on this page. `ids` says which page they belong to; until then the cells load.
  const [progress, setProgress] = useState<{ ids: string; byUser: Record<string, UserProgressSummary>; error: boolean }>({ ids: "", byUser: {}, error: false });
  const [progressRetry, setProgressRetry] = useState(0);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [teamError, setTeamError] = useState("");
  const [creatingTeam, setCreatingTeam] = useState(false);
  const [teams, setTeams] = useState<ApiTeam[] | null>(null);
  const [teamsError, setTeamsError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    void listSkills().then((r) => {
      if (r.ok) setSkills(r.data ?? []);
    });
  }, []);

  // What the Bill Type and SBU filters offer. Read again after every change, since a new bill type may have appeared.
  useEffect(() => {
    if (!central) return;
    let outdated = false;
    void getCentralRndValues().then((r) => {
      if (!outdated && r.ok) setValues(r.data!);
    });
    return () => {
      outdated = true;
    };
  }, [central, reloadKey]);

  useEffect(() => {
    let outdated = false; // a newer search, or leaving the page, wins over this answer
    void listUsers({
      q: search,
      position: (pos || undefined) as Position | undefined,
      resource: (resource || undefined) as UserResource | undefined,
      skill,
      ...(central ? { billType, sbu, sort: sort.sort, dir: sort.dir } : {}),
      page,
      pageSize: PAGE_SIZE,
    }).then((r) => {
      if (outdated) return;
      setAnswer((last) => ({ key: readKey, users: r.ok ? r.data! : last.users, error: r.ok ? "" : r.error }));
    });
    return () => {
      outdated = true;
    };
  }, [search, pos, resource, skill, central, billType, sbu, sort, page, readKey]);

  const pageIds = (users?.items ?? []).map((u) => u.userId).join(",");
  useEffect(() => {
    if (!pageIds) return;
    let outdated = false;
    void listUserSummaries(pageIds.split(",")).then((r) => {
      if (outdated) return;
      setProgress({ ids: pageIds, byUser: r.ok ? Object.fromEntries(r.data!.items.map((i) => [i.userId, i])) : {}, error: !r.ok });
    });
    return () => {
      outdated = true;
    };
  }, [pageIds, progressRetry]);
  const progressOf = (userId: string): ProgressCellState => {
    if (progress.ids !== pageIds) return { kind: "loading" };
    const summary = progress.byUser[userId];
    return summary ? { kind: "ready", summary } : { kind: "error" };
  };

  const loadTeams = useCallback(() => {
    void listWorkspaceTeams().then((r) => {
      setTeamsError(r.ok ? "" : r.error);
      if (r.ok) setTeams(r.data!);
    });
  }, []);
  // Loaded again each time the tab is opened, so a team made by Add user appears too.
  useEffect(() => {
    if (tab === "teams") loadTeams();
  }, [tab, loadTeams]);

  /** Every user (the API ignores the filters here) as one XLSX file. */
  const exportAll = async () => {
    const r = await exportUsers();
    if (!r.ok) return toast(r.error);
    const { default: writeXlsxFile } = await import("write-excel-file/browser");
    const columns = EXPORT_WIDTHS.map((width) => ({ width }));
    await writeXlsxFile(exportSheet(r.data ?? []), { columns, sheet: "All users" }).toFile(`all_users_${todayISO()}.xlsx`);
    toast("Exported all user info.");
  };

  const rows = users?.items ?? [];

  // Leaving the Central R&D view drops its filters and order, so they never apply to another list unseen.
  const chooseResource = (value: string) => {
    setResource(value);
    if (value !== CENTRAL_RND_FILTER) {
      setBillType("");
      setSbu("");
      setSort(DEFAULT_SORT);
    }
    setPage(1);
  };

  const openAction = async (what: RowAction, user: UserListItem) => {
    if (what !== "edit") return setAction({ kind: what, user });
    const r = await getUserProfile(user.userId);
    if (!r.ok) return toast(r.error, "error");
    setAction({ kind: "edit", profile: r.data! });
  };
  const done = (message: string) => {
    setAction(null);
    setReloadKey((k) => k + 1);
    toast(message);
  };
  // After an upload: the list and the Central R&D filter values are read again (the same key that reloads them after Edit and Archive).
  const uploadFinished = (message: string) => {
    setUploadOpen(false);
    setReloadKey((k) => k + 1);
    if (message) toast(message);
  };
  // A chosen value that no active user has any more stays in the list, so the select never shows a blank.
  const withChosen = (list: string[], chosen: string) => (chosen && !list.includes(chosen) ? [chosen, ...list] : list);

  return (
    <div>
      <PageHeader
        title="All Users"
        description="Every active user of the workspace. You can change only the users you manage. Users whose training period ends move to the Archive."
        actions={<UsersPageActions tab={tab} onUpload={() => setUploadOpen(true)} onExport={exportAll} onCreateTeam={() => { setTeamError(""); setTeamOpen(true); }} />}
      />
      <Tabs label="Directory" value={tab} onChange={setTab} tabs={[{ id: "trainees", label: users ? `Users (${users.total})` : "Users" }, { id: "teams", label: teams ? `Teams (${teams.length})` : "Teams" }]} />

      {tab === "trainees" && (
        <>
          <div className={central ? "mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-7" : "mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"}>
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input aria-label="Search by ID or name" placeholder="Search by ID or name" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
            </div>
            <Select aria-label="Position" value={pos} onChange={(e) => { setPos(e.target.value); setPage(1); }}>
              <option value="">All positions</option>
              {Object.entries(POSITION_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
            <Select aria-label="Resources" value={resource} onChange={(e) => chooseResource(e.target.value)}>
              <option value="">All resources</option>
              {Object.entries(RESOURCE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
            <Select aria-label="Skill" value={skill} onChange={(e) => { setSkill(e.target.value); setPage(1); }}>
              <option value="">All skills</option>
              {skills.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
            {central && (
              <>
                <Select aria-label="Bill Type" value={billType} onChange={(e) => { setBillType(e.target.value); setPage(1); }}>
                  <option value="">All bill types</option>
                  {withChosen(values.billTypes, billType).map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </Select>
                <Select aria-label="SBU" value={sbu} onChange={(e) => { setSbu(e.target.value); setPage(1); }}>
                  <option value="">All SBUs</option>
                  {withChosen(values.sbus, sbu).map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </Select>
              </>
            )}
          </div>

          {usersError ? (
            <EmptyState title="Could not load the users." description={usersError} action={<Button onClick={() => setReloadKey((k) => k + 1)}>Try again</Button>} />
          ) : !users && loadingUsers ? (
            <p className="py-8 text-center text-sm text-muted">Loading users…</p>
          ) : rows.length === 0 ? (
            <EmptyState title="No users match these filters." />
          ) : (
            <UsersTable rows={rows} central={central} loading={loadingUsers} sort={sort} onSort={(next) => { setSort(next); setPage(1); }} progressOf={progressOf} onAction={(what, user) => void openAction(what, user)} />
          )}
          {progress.error && progress.ids === pageIds && (
            <p className="mt-2 text-xs text-muted">
              Could not load the progress figures.{" "}
              <button type="button" className="underline hover:text-ink" onClick={() => setProgressRetry((n) => n + 1)}>
                Try again
              </button>
            </p>
          )}
          <Pagination page={users?.page ?? page} pages={users?.totalPages ?? 1} onChange={setPage} />
        </>
      )}

      {action?.kind === "billing" && (
        <BillingDialog userId={action.user.userId} name={action.user.name} billType={action.user.billType} nonBilledSince={action.user.nonBilledSince} onClose={() => setAction(null)} onSaved={(p) => done(`Billing updated for ${p.name}.`)} />
      )}
      {action?.kind === "archive" && <ArchiveUserDialog userId={action.user.userId} name={action.user.name} onClose={() => setAction(null)} onArchived={() => done(`${action.user.name} was archived.`)} />}
      {action?.kind === "edit" && <EditUserDialog profile={action.profile} onClose={() => setAction(null)} onSaved={(m) => done(m)} />}

      {uploadOpen && <UploadUsersDialog onClose={() => setUploadOpen(false)} onFinished={uploadFinished} />}

      {tab === "teams" && <TeamsTab teams={teams} error={teamsError} onRemoved={loadTeams} onRenamed={loadTeams} />}

      <Dialog
        open={teamOpen}
        onClose={() => setTeamOpen(false)}
        title="Create team"
        footer={
          <>
            <Button variant="secondary" onClick={() => setTeamOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={creatingTeam}
              onClick={async () => {
                setTeamError("");
                setCreatingTeam(true);
                const r = await createTeam(teamName);
                setCreatingTeam(false);
                if (!r.ok) return setTeamError(r.error);
                loadTeams();
                setTeamOpen(false);
                setTeamName("");
                toast("Team created. You are its PM.");
              }}
            >
              Create
            </Button>
          </>
        }
      >
        <Field label="Team name" htmlFor="tmn" required error={teamError} hint="A team has exactly one PM at a time.">
          <Input id="tmn" value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="Team Delta" />
        </Field>
      </Dialog>
    </div>
  );
}
