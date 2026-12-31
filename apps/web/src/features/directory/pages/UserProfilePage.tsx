"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { SYSTEM_FEEDBACK_PREFIX, type UserProfileResponse } from "@bs23/contracts";
import { BackLink } from "@/features/learning";
import { UserAssessmentResults } from "@/features/assessment";
import { UserRecognitionCard } from "@/features/gamification-core";
import { UserAttendance } from "@/features/attendance";
import { getUserProfile, saveFeedback } from "../api";
import { ArchiveUserDialog } from "../components/archive-user-dialog";
import { ResetPasswordDialog } from "../components/reset-password-dialog";
import { CentralRndCard } from "../components/central-rnd-card";
import { EditUserDialog } from "../components/edit-user-dialog";
import { IncompleteNote } from "../components/incomplete-mark";
import { UserLearning } from "../components/user-learning";
import { UserSprint } from "../components/user-sprint";
import { Avatar, Badge, Button, Card, EmptyState, KeyValue, Tabs, Textarea } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatDateTime, MODE_LABEL, POSITION_LABEL, RESOURCE_LABEL, tenureLabel } from "@/lib/utils";
import { Archive, KeyRound, Pencil } from "lucide-react";

type Part = "personal" | "skills" | "learning" | "sprint" | "attendance" | "feedback";

// Personal information and the LND feedback come from the directory API. The Skills, Learning, Sprint and Attendance parts are read-only
// views of what the owning modules (assessment, learning, sprint, attendance) answer for this user. Every PM of the workspace sees and
// manages every user of it.
export default function TraineeProfilePM() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [part, setPart] = useState<Part>("personal");
  const [editOpen, setEditOpen] = useState(0);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [fbText, setFbText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // The last answer of the API; `key` says which read it belongs to.
  const [answer, setAnswer] = useState<{ key: string; profile: UserProfileResponse | null; error: string }>({ key: "", profile: null, error: "" });
  const readKey = `${id}|${reloadKey}`;
  const loading = answer.key !== readKey;
  const p = answer.profile && answer.profile.userId.toLowerCase() === id.toLowerCase() ? answer.profile : null;

  useEffect(() => {
    let outdated = false; // a newer read, or leaving the page, wins over this answer
    void getUserProfile(id).then((r) => {
      if (outdated) return;
      setAnswer((last) => ({ key: readKey, profile: r.ok ? r.data! : last.profile, error: r.ok ? "" : r.error }));
    });
    return () => {
      outdated = true;
    };
  }, [id, readKey]);

  const back = <Link href="/pm/users" className="text-sm font-medium text-brand-600">Back to All Users</Link>;

  if (!p && loading) return <p className="py-8 text-center text-sm text-muted">Loading profile…</p>;
  if (!p || (!loading && answer.error)) {
    return (
      <EmptyState
        title="Could not open this profile."
        description={answer.error || "The user was not found."}
        action={
          <span className="flex items-center gap-4">
            <Button onClick={() => setReloadKey((k) => k + 1)}>Try again</Button>
            {back}
          </span>
        }
      />
    );
  }

  const archivedDay = p.archivedAt ? p.archivedAt.slice(0, 10) : null;
  // Lines the directory wrote by itself (archive, activate) are history, not the PM's own latest feedback.
  const latest = p.feedback.find((f) => !f.text.startsWith(SYSTEM_FEEDBACK_PREFIX))?.text ?? "";
  const fbValue = fbText ?? latest;

  const onSave = async () => {
    setSaving(true);
    const r = await saveFeedback(p.userId, fbValue);
    setSaving(false);
    if (!r.ok) return toast(r.error, "error");
    setFbText(null);
    setReloadKey((k) => k + 1);
    toast("Feedback saved as a new version.");
  };

  return (
    <div>
      <BackLink href={p.archivedAt ? "/pm/archive" : "/pm/users"} label={p.archivedAt ? "Archive" : "All Users"} />
      <IncompleteNote fields={p.autoFilledFields} />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={p.name} src={p.photoPath ?? undefined} size={56} />
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-semibold">
              {p.name}
              {p.archivedAt && <Badge tone="gray">Inactive · archived</Badge>}
            </h1>
            <p className="text-sm text-muted">
              {p.userId} · {p.customPosition ?? POSITION_LABEL[p.position]} · {RESOURCE_LABEL[p.resource]} · {archivedDay ? `Archived ${formatDate(archivedDay)}` : tenureLabel(p.onboardDate)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <Link className="rounded-lg bg-brand-600 px-3 py-2 font-medium text-white hover:bg-brand-700" href={`/pm/reports?trainee=${p.userId}`}>
            Report
          </Link>
        </div>
      </div>

      <Tabs
        label="User profile sections"
        value={part}
        onChange={setPart}
        tabs={[
          { id: "personal", label: "Personal information" },
          { id: "skills", label: "Skills analysis" },
          { id: "learning", label: "Learning & course results" },
          { id: "sprint", label: "Sprint & recent work" },
          { id: "attendance", label: "Attendance" },
          { id: "feedback", label: "Feedback" },
        ]}
      />

      {part === "personal" && (
        <Card title="Personal information" action={<span className="flex flex-col items-end gap-2"><Button size="sm" variant="secondary" onClick={() => setEditOpen(editOpen + 1)}><Pencil className="h-4 w-4" /> Edit</Button>{!p.archivedAt && <Button size="sm" variant="secondary" onClick={() => setResetOpen(true)}><KeyRound className="h-4 w-4" /> Reset password</Button>}{!p.archivedAt && <Button size="sm" variant="secondary" onClick={() => setArchiveOpen(true)}><Archive className="h-4 w-4" /> Archive</Button>}</span>}>
          <KeyValue
            items={[
              ["Full name", p.name],
              ["User ID", p.userId],
              ["Email", p.email],
              ["Position", p.customPosition ?? POSITION_LABEL[p.position]],
              ["Resources", RESOURCE_LABEL[p.resource]],
              ["Attendance mode", MODE_LABEL[p.attendanceMode]],
              ["Onboarding date", archivedDay ? formatDate(p.onboardDate) : `${formatDate(p.onboardDate)} (${tenureLabel(p.onboardDate)})`],
              ["Departure date", p.departureDate ? formatDate(p.departureDate) : "Not set"],
              ["Team", p.teams.length ? p.teams.map((t) => t.name).join(", ") : "—"],
              ["Skills", p.skills.length ? p.skills.join(", ") : "None yet"],
              ["Skill assessment", p.skillAssessmentMinutes && p.skillAssessmentMarks ? `${p.skillAssessmentMinutes} minutes, ${p.skillAssessmentMarks} marks` : "—"],
              ["Account status", archivedDay ? `Inactive — archived ${formatDate(archivedDay)}` : p.mustChangePassword ? "Temporary password — not changed yet" : "Active"],
              ["Bio / learning goals", p.bio || "—"],
            ]}
          />
        </Card>
      )}
      {part === "personal" && p.resource === "CENTRAL_RND" && (
        <div className="mt-6">
          <CentralRndCard details={p} description="Use Edit to change these details." />
        </div>
      )}
      {part === "skills" && <UserAssessmentResults key={p.userId} userId={p.userId} />}
      {part === "learning" && <UserLearning userId={id} />}
      {part === "sprint" && <UserSprint userId={id} />}
      {part === "attendance" && <UserAttendance userId={id} />}


      {part === "feedback" && (
        <Card title="LND feedback" description="Kept separate from AI findings and report comments. Every save creates a new version.">
          <Textarea aria-label="LND feedback" rows={5} value={fbValue} onChange={(e) => setFbText(e.target.value)} />
          <div className="mt-3 flex justify-end">
            <Button disabled={saving || fbText == null || fbText === latest || !fbText.trim()} onClick={onSave}>
              Save feedback
            </Button>
          </div>
          {p.feedback.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-sm font-medium">Version history</p>
              <ul className="space-y-2">
                {p.feedback.map((f) => (
                  <li key={f.version} className="rounded-lg bg-slate-50 p-3 text-sm">
                    <p className="text-xs text-muted">
                      v{f.version} · {f.authorName} · {formatDateTime(f.createdAt)}
                    </p>
                    <p className="mt-1">{f.text.startsWith(SYSTEM_FEEDBACK_PREFIX) ? f.text.slice(SYSTEM_FEEDBACK_PREFIX.length) : f.text}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}
      {part === "feedback" && (
        <div className="mt-6">
          <UserRecognitionCard userId={p.userId} />
        </div>
      )}
      {resetOpen && <ResetPasswordDialog userId={p.userId} name={p.name} onClose={() => setResetOpen(false)} />}
      {archiveOpen && <ArchiveUserDialog userId={p.userId} name={p.name} onClose={() => setArchiveOpen(false)} onArchived={() => { setArchiveOpen(false); setReloadKey((k) => k + 1); toast(`${p.name} was archived.`); }} />}
      {editOpen > 0 && <EditUserDialog key={editOpen} profile={p} onClose={() => setEditOpen(0)} onSaved={(m) => { toast(m); setReloadKey((k) => k + 1); }} />}
    </div>
  );
}
