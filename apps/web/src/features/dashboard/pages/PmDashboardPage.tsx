"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Clock, UserCheck, UserCog, UserPlus, UserX, Users } from "lucide-react";
import { useMe } from "@/features/shell";
import type { PmDashboardResponse } from "@bs23/contracts";
import { fetchPmDashboard } from "../api";
import { SECTOR_COLOR, SECTOR_LABEL } from "../sectors";
import { useSprintData } from "@/features/sprint";
import { AiTasksCard } from "@/features/ai-tasks";
import { TraineeFormDialog, AddPMDialog } from "@/features/directory";
import { SectorGrowth } from "../components/sector-growth";
import { Avatar, Button, Card, ErrorState, ProgressBar, StatCard } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { cn, parseISODate, todayISO } from "@/lib/utils";

const TONES = {
  green: "bg-emerald-50 text-emerald-700",
  amber: "bg-amber-50 text-amber-800",
  red: "bg-red-50 text-red-700",
  blue: "bg-brand-50 text-brand-700",
  purple: "bg-violet-50 text-violet-700",
  slate: "bg-slate-100 text-slate-700",
} as const;

function Tile({ label, value, tone, hint }: { label: string; value: ReactNode; tone: keyof typeof TONES; hint?: string }) {
  return (
    <div className={cn("rounded-lg px-3 py-2.5", TONES[tone])}>
      <p className="text-2xl font-semibold leading-tight tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs font-medium">{label}</p>
      {hint && <p className="text-[11px] opacity-80">{hint}</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-t border-line pt-5 first:border-t-0 first:pt-0 [&:not(:first-child)]:mt-5">
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</p>
      {children}
    </div>
  );
}

/** Stacked bar that never renders an empty segment. */
function Split({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <>
      <div role="img" aria-label={parts.map((p) => `${p.label}: ${p.value}`).join(", ")} className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-100">
        {total > 0 && parts.filter((p) => p.value > 0).map((p) => <div key={p.label} style={{ flex: p.value, background: p.color }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <i className="h-2 w-2 rounded-full" style={{ background: p.color }} />
            {p.label} · {p.value}
          </li>
        ))}
      </ul>
    </>
  );
}

export default function PMDashboard() {
  // `user` carries the signed-in profile that the sign-in step read from the API.
  const { user } = useMe();
  const toast = useToast();
  const [pmOpen, setPmOpen] = useState(0);
  const [userOpen, setUserOpen] = useState(0);
  const dashboard = useSprintData(() => fetchPmDashboard(), "Could not load the dashboard.");
  const today = dashboard.data?.today ?? todayISO();
  const hour = new Date().getHours();

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">
            {hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}, {user.name.split(" ")[0]}
          </h1>
          <p className="text-sm text-muted">{parseISODate(today).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setUserOpen(userOpen + 1)}>
            <UserPlus className="h-4 w-4" aria-hidden /> Add Users
          </Button>
          <Button variant="secondary" onClick={() => setPmOpen(pmOpen + 1)}>
            <UserCog className="h-4 w-4" aria-hidden /> Add PM
          </Button>
        </div>
      </div>

      {dashboard.error && <ErrorState message={dashboard.error} onRetry={() => void dashboard.reload()} />}
      {dashboard.loading && <p className="text-sm text-muted">Loading the dashboard…</p>}
      <div className="mb-6"><AiTasksCard /></div>
      {dashboard.data && <Figures d={dashboard.data} />}

      {userOpen > 0 && <TraineeFormDialog key={userOpen} open onClose={() => setUserOpen(0)} onSaved={(m) => { toast(m); void dashboard.reload(); }} />}
      {pmOpen > 0 && <AddPMDialog key={pmOpen} open onClose={() => setPmOpen(0)} onSaved={(m) => toast(m)} />}
    </div>
  );
}

function Figures({ d }: { d: PmDashboardResponse }) {
  const a = d.attendance;
  const active = d.users.active;
  const sectors = d.sectors.map((s) => ({ ...s, key: s.sector, label: SECTOR_LABEL[s.sector], color: SECTOR_COLOR[s.sector] }));
  const growthRows = d.growth.rows.map(({ sector, ...row }) => ({ ...row, key: sector, label: SECTOR_LABEL[sector], color: SECTOR_COLOR[sector] }));
  const maxSector = Math.max(1, ...sectors.map((s) => s.count));
  const courseTotal = d.courses.active + d.courses.completed;
  const coursePct = courseTotal ? Math.round((d.courses.completed / courseTotal) * 100) : 0;

  return (
    <>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total Users" value={d.users.total} hint={`${d.users.active} active · ${d.users.inactive} inactive`} icon={<Users className="h-5 w-5" />} href="/pm/users" />
        <StatCard label="Active Users" value={d.users.active} hint="Currently in training" icon={<UserCheck className="h-5 w-5" />} href="/pm/users" />
        <StatCard label="Inactive Users" value={d.users.inactive} hint="Period ended · archived" icon={<UserX className="h-5 w-5" />} href="/pm/archive" />
        <StatCard label="Pending Requested Courses" value={d.pendingCourseRequests} hint="Requested by users" icon={<Clock className="h-5 w-5" />} href="/pm/courses" />
      </div>

      <div className="mt-6">
        <Card title="Operations Summary" description={`Today's attendance · ${parseISODate(d.today).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`}>
          <Section title="Today's attendance">
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:items-center">
              <div>
                <div className="mb-3 flex items-baseline justify-between text-sm">
                  <span>Attendance rate</span>
                  <b className="text-lg tabular-nums">{a.rate == null ? "No data" : `${a.rate}%`}</b>
                </div>
                <Split
                  parts={[
                    { label: "Present", value: a.present, color: "#10b981" },
                    { label: "Work from home", value: a.wfh, color: "#0ea5e9" },
                    { label: "Late", value: a.late, color: "#f59e0b" },
                    { label: "Absent", value: a.absent, color: "#ef4444" },
                    { label: "On leave", value: a.leave, color: "#8b5cf6" },
                  ]}
                />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                <Tile label="Present" value={a.present} tone="green" />
                <Tile label="Work from home" value={a.wfh} tone="blue" hint="Online users" />
                <Tile label="Late" value={a.late} tone="amber" />
                <Tile label="Absent" value={a.absent} tone="red" hint="No record and no leave" />
                <Tile label="On leave" value={a.leave} tone="purple" hint="Approved leave" />
                <Tile label="Not synced yet" value={a.notSynced} tone="slate" hint="Not counted" />
              </div>
            </div>
            {d.isHoliday ? (
              <p className="mt-3 text-xs text-muted">Weekend / holiday: no attendance is expected today.</p>
            ) : (
              a.notSynced > 0 && <p className="mt-3 text-xs text-muted">{a.notSynced} user(s) are not synced yet. Those days are not counted until the ERP data is in.</p>
            )}
          </Section>
        </Card>
      </div>

      <div className="mt-6">
        <SectorGrowth months={d.growth.months} rows={growthRows} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Skill Analysis Summary" description={`${active} active users across ${sectors.length} sectors`}>
          <Section title="Sector distribution">
            <ul className="space-y-3">
              {sectors.map((s) => (
                <li key={s.key}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2">
                      <i className="h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} />
                      {s.label}
                    </span>
                    <span className="font-semibold tabular-nums">{s.count}</span>
                  </div>
                  <div role="progressbar" aria-label={`${s.label} users`} aria-valuenow={s.count} aria-valuemin={0} aria-valuemax={active} className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full" style={{ width: `${(s.count / maxSector) * 100}%`, background: s.color }} />
                  </div>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Top performers · assessment marks">
            {d.topPerformers.length === 0 ? (
              <p className="text-sm text-muted">No assessment results yet.</p>
            ) : (
              <ol className="space-y-2">
                {d.topPerformers.map((p, i) => (
                  <li key={p.userId}>
                    <Link href={`/pm/trainees/${p.userId}`} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2.5 hover:bg-slate-50">
                      <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold", i === 0 ? "bg-amber-100 text-amber-800" : i === 1 ? "bg-slate-200 text-slate-700" : "bg-orange-100 text-orange-800")} aria-label={`Rank ${i + 1}`}>
                        {i + 1}
                      </span>
                      <Avatar name={p.name} size={34} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{p.name}</span>
                        <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                          <i className="h-2 w-2 rounded-full" style={{ background: SECTOR_COLOR[p.sector] }} />
                          {SECTOR_LABEL[p.sector]}
                        </span>
                      </span>
                      <span className="text-right tabular-nums">
                        <b className="text-base">{p.marks}</b> <span className="text-xs text-muted">/ {p.total}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </Section>
        </Card>

        <Card title="Course Analysis Summary" description="Courses, exams and daily sprint">
          <Section title="Course completion">
            <div className="grid grid-cols-2 gap-3">
              <Tile label="Active courses" value={d.courses.active} tone="blue" />
              <Tile label="Completed courses" value={d.courses.completed} tone="green" />
            </div>
            <div className="mt-3">
              <ProgressBar value={coursePct} tone="green" label="Completed courses" />
              <p className="mt-2 text-xs text-muted">
                {coursePct}% of {courseTotal} course assignments completed
              </p>
            </div>
          </Section>
          <Section title="Exam / assessment progress">
            <div className="grid grid-cols-3 gap-3">
              <Tile label="Submitted" value={d.exams.submitted} tone="green" />
              <Tile label="In progress" value={d.exams.inProgress} tone="blue" />
              <Tile label="Overdue" value={d.exams.overdue} tone="red" />
            </div>
          </Section>
          <Section title="Daily sprint progress · today">
            <div className="grid grid-cols-2 gap-3">
              <Tile label="Completed" value={d.sprint.done} tone="green" hint={!d.isHoliday && d.sprint.eligible ? `${Math.round((d.sprint.done / d.sprint.eligible) * 100)}% of users` : undefined} />
              <Tile label="Not completed" value={d.isHoliday ? "—" : d.sprint.notDone} tone="amber" hint={!d.isHoliday && d.sprint.eligible ? `${Math.round((d.sprint.notDone / d.sprint.eligible) * 100)}% of users` : undefined} />
            </div>
            <div className="mt-3">
              <Split
                parts={[
                  { label: "Completed", value: d.sprint.done, color: "#10b981" },
                  // No sprint is expected on a weekend or holiday, so nobody has missed one.
                  { label: "Not completed", value: d.isHoliday ? 0 : d.sprint.notDone, color: "#f59e0b" },
                ]}
              />
              {d.isHoliday && <p className="mt-2 text-xs text-muted">Weekend / holiday: no sprint is expected today.</p>}
            </div>
          </Section>
        </Card>
      </div>
    </>
  );
}
