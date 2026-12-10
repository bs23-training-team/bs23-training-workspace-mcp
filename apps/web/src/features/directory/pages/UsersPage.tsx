"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Position, UserListResponse, UserProgressSummary, UserResource } from "@bs23/contracts";
import { Download, Plus, Search } from "lucide-react";
import { TeamsTab } from "../components/teams-tab";
import { PROGRESS_HEAD, UserProgressCells, type ProgressCellState } from "../components/user-progress-cells";
import { createTeam, exportUsers, listWorkspaceTeams, listSkills, listUserSummaries, listUsers, type ApiTeam } from "../api";
import { Avatar, Button, EmptyState, Field, Input, PageHeader, Pagination, Select, Table, Tabs, Td } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { formatDate, POSITION_LABEL, RESOURCE_LABEL, tenureLabel, todayISO } from "@/lib/utils";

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
  const [page, setPage] = useState(1);

  // The last answer of the API. It stays while the next one is loading, and `key` says which read it belongs to.
  const [answer, setAnswer] = useState<{ key: string; users: UserListResponse | null; error: string }>({ key: "", users: null, error: "" });
  const [reloadKey, setReloadKey] = useState(0);
  const readKey = `${search}|${pos}|${resource}|${skill}|${page}|${reloadKey}`;
  const loadingUsers = answer.key !== readKey;
  const users = answer.users;
  const usersError = loadingUsers ? "" : answer.error;
  const [skills, setSkills] = useState<string[]>([]);

  // The progress figures of the users on this page. `ids` says which page they belong to; until then the cells load.
  const [progress, setProgress] = useState<{ ids: string; byUser: Record<string, UserProgressSummary>; error: boolean }>({ ids: "", byUser: {}, error: false });
  const [progressRetry, setProgressRetry] = useState(0);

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

  useEffect(() => {
    let outdated = false; // a newer search, or leaving the page, wins over this answer
    void listUsers({
      q: search,
      position: (pos || undefined) as Position | undefined,
      resource: (resource || undefined) as UserResource | undefined,
      skill,
      page,
      pageSize: PAGE_SIZE,
    }).then((r) => {
      if (outdated) return;
      setAnswer((last) => ({ key: readKey, users: r.ok ? r.data! : last.users, error: r.ok ? "" : r.error }));
    });
    return () => {
      outdated = true;
    };
  }, [search, pos, resource, skill, page, readKey]);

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
    const head = ["Name", "User ID", "Email", "Position", "Resources", "Skills", "Teams", "Onboarding date", "Departure date", "Tenure"].map((value) => ({ value, fontWeight: "bold" as const, backgroundColor: "#e8eefc" }));
    const body = (r.data ?? []).map((u) => [
      { value: u.name },
      { value: u.userId },
      { value: u.email },
      { value: u.customPosition ?? POSITION_LABEL[u.position] },
      { value: RESOURCE_LABEL[u.resource] },
      { value: u.skills.join(", ") },
      { value: u.teams.join(", ") },
      { value: formatDate(u.onboardDate) },
      { value: u.departureDate ? formatDate(u.departureDate) : "Not set" },
      { value: tenureLabel(u.onboardDate) },
    ]);
    const columns = [24, 12, 30, 14, 14, 30, 20, 16, 16, 14].map((width) => ({ width }));
    await writeXlsxFile([head, ...body], { columns, sheet: "All users" }).toFile(`all_users_${todayISO()}.xlsx`);
    toast("Exported all user info.");
  };

  const rows = users?.items ?? [];

  return (
    <div>
      <PageHeader
        title="All Users"
        description="Every active user of the workspace. You can change only the users you manage. Users whose training period ends move to the Archive."
        actions={
          tab === "trainees" ? (
            <Button onClick={exportAll}>
              <Download className="h-4 w-4" /> Export all user info
            </Button>
          ) : (
            <Button onClick={() => { setTeamError(""); setTeamOpen(true); }}>
              <Plus className="h-4 w-4" /> Create team
            </Button>
          )
        }
      />
      <Tabs label="Directory" value={tab} onChange={setTab} tabs={[{ id: "trainees", label: users ? `Users (${users.total})` : "Users" }, { id: "teams", label: teams ? `Teams (${teams.length})` : "Teams" }]} />

      {tab === "trainees" && (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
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
            <Select aria-label="Resources" value={resource} onChange={(e) => { setResource(e.target.value); setPage(1); }}>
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
          </div>

          {usersError ? (
            <EmptyState title="Could not load the users." description={usersError} action={<Button onClick={() => setReloadKey((k) => k + 1)}>Try again</Button>} />
          ) : !users && loadingUsers ? (
            <p className="py-8 text-center text-sm text-muted">Loading users…</p>
          ) : rows.length === 0 ? (
            <EmptyState title="No users match these filters." />
          ) : (
            <Table head={["Users", "Position", "Skills", "Resources", "Onboarded", "Departure date", "Tenure", ...PROGRESS_HEAD, "Latest feedback"]}>
              {rows.map((u) => (
                <tr key={u.userId} className={loadingUsers ? "opacity-60" : undefined}>
                  <Td>
                    <Link href={`/pm/trainees/${u.userId}`} className="flex items-center gap-2 font-medium hover:text-brand-700">
                      <Avatar name={u.name} src={u.photoPath ?? undefined} size={28} />
                      <span>
                        {u.name}
                        <span className="block text-xs font-normal text-muted">{u.userId}</span>
                      </span>
                    </Link>
                  </Td>
                  <Td>{u.customPosition ?? POSITION_LABEL[u.position]}</Td>
                  <Td className="max-w-48">
                    <span className="line-clamp-2 text-xs" title={u.skills.join(", ")}>
                      {u.skills.length ? u.skills.join(", ") : "None yet"}
                    </span>
                  </Td>
                  <Td>{RESOURCE_LABEL[u.resource]}</Td>
                  <Td>{formatDate(u.onboardDate)}</Td>
                  <Td>{u.departureDate ? formatDate(u.departureDate) : <span className="text-muted">Not set</span>}</Td>
                  <Td>{tenureLabel(u.onboardDate)}</Td>
                  <UserProgressCells state={progressOf(u.userId)} />
                  <Td className="max-w-52">
                    <span className="line-clamp-2 text-xs text-muted">{u.latestFeedback ?? "—"}</span>
                  </Td>
                </tr>
              ))}
            </Table>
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
