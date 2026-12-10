"use client";

// Weekly quests, read and changed through the API (E10). Nothing here decides a rule: the API checks the dates, the
// target, who may record or verify, and pays the XP once. A panel shows the API's own message when it refuses.
//
//   variant "user": the user's own quests and progress.
//   variant "pm":   the "Create weekly quest" form and the progress of every active user. Any PM can record and verify
//                   for any user of the workspace.
//
// `refreshKey`: change it to make the panel read again. `onXpChanged`: called after a verify that paid XP, so the page
// can reload the XP data it shows.
//
// The "pm" variant renders two cards (create, progress) to sit in the page's own grid, like the old screen.

import { useState } from "react";
import type { PmQuestProgressView, QuestProgressView, QuestView } from "@bs23/contracts";
import { Button, Card, EmptyState, ErrorState, Field, Input, Loading, Textarea } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { DesignCard } from "./design-card";
import { addDays, formatDate, todayISO, weekStartOf } from "@/lib/utils";
import { createQuest, recordAndVerify } from "../api";
import { useMyQuestProgress, usePmQuestProgress, useQuestUsers, useQuests } from "../hooks";

export type QuestsPanelProps = {
  variant: "user" | "pm";
  refreshKey?: number;
  onXpChanged?: () => void;
};

export function QuestsPanel({ variant, refreshKey, onXpChanged }: QuestsPanelProps) {
  return variant === "pm" ? <PmQuests refreshKey={refreshKey} onXpChanged={onXpChanged} /> : <UserQuests refreshKey={refreshKey} />;
}

const questLine = (q: QuestView) => `${q.description} ${formatDate(q.startDate)} – ${formatDate(q.endDate)}`;

// ---------- user ----------

function UserQuests({ refreshKey }: { refreshKey?: number }) {
  const quests = useQuests(refreshKey);
  const progress = useMyQuestProgress(refreshKey);
  const [earlier, setEarlier] = useState(false);
  const error = quests.error ?? progress.error;
  const retry = () => {
    quests.reload();
    progress.reload();
  };
  // The card is about the quests still running; ended ones open on request.
  const today = todayISO();
  const running = (quests.data ?? []).filter((q) => q.endDate >= today);
  const ended = (quests.data ?? []).filter((q) => q.endDate < today);
  const shown = earlier ? [...running, ...ended] : running;

  return (
    <DesignCard title="Weekly quests">
      {quests.data === undefined || progress.data === undefined ? (
        error ? <ErrorState message={error} onRetry={retry} /> : <Loading />
      ) : (
        <>
          {error && <ErrorState message={error} onRetry={retry} />}
          {shown.length === 0 ? (
            <EmptyState title="No running quest" description="Your PM adds weekly quests here." />
          ) : (
            <ul className="space-y-4">
              {shown.map((q) => (
                <UserQuest key={q.id} quest={q} progress={progress.data?.find((p) => p.questId === q.id)} />
              ))}
            </ul>
          )}
          {running.length > 0 && <p className="mt-4 text-xs text-muted">Ends {formatDate(running.map((q) => q.endDate).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0]!)}</p>}
          {ended.length > 0 && (
            <button type="button" className="mt-3 text-xs font-medium text-brand-700" onClick={() => setEarlier(!earlier)}>
              {earlier ? "Hide ended quests" : `Show ended quests (${ended.length})`}
            </button>
          )}
        </>
      )}
    </DesignCard>
  );
}

function UserQuest({ quest, progress }: { quest: QuestView; progress?: QuestProgressView }) {
  const count = progress?.count ?? 0;
  const pct = Math.min(100, Math.round((count / quest.target) * 100));
  const verified = progress?.verifiedAt ? `Verified ${formatDate(progress.verifiedAt)}` : "Awaiting PM verification";
  return (
    <li title={`${questLine(quest)} · +${quest.reward} XP · ${verified}`}>
      <div className="mb-2 flex items-center justify-between gap-2 text-sm">
        <span className="min-w-0 break-words text-ink">{quest.name}</span>
        <span className="shrink-0 rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700">
          {count} of {quest.target}
        </span>
      </div>
      <div role="progressbar" aria-label={quest.name} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-2.5 overflow-hidden rounded-full bg-brand-50">
        <div className="h-full rounded-full bg-gradient-to-r from-[#1b7ff0] to-[#38b6ff]" style={{ width: `${pct}%` }} />
      </div>
    </li>
  );
}

// ---------- PM ----------

function PmQuests({ refreshKey, onXpChanged }: { refreshKey?: number; onXpChanged?: () => void }) {
  const quests = useQuests(refreshKey);
  const progress = usePmQuestProgress(refreshKey);
  const users = useQuestUsers(refreshKey);
  const error = quests.error ?? progress.error ?? users.error;
  const retry = () => {
    quests.reload();
    progress.reload();
    users.reload();
  };

  return (
    <>
      <CreateQuestCard onCreated={quests.reload} />
      <Card className="lg:col-span-2" title="Quest progress" description="Progress counts only after you verify it.">
        {quests.data === undefined || progress.data === undefined || users.data === undefined ? (
          error ? <ErrorState message={error} onRetry={retry} /> : <Loading />
        ) : (
          <>
            {error && <ErrorState message={error} onRetry={retry} />}
            {quests.data.length === 0 ? (
              <EmptyState title="No quests yet" description="Create a weekly quest to start." />
            ) : (
              quests.data.map((q) => (
                <QuestProgress
                  key={q.id}
                  quest={q}
                  rows={rowsFor(q, users.data ?? [], progress.data ?? [])}
                  onChanged={(paid) => {
                    progress.reload();
                    if (paid) onXpChanged?.();
                  }}
                />
              ))
            )}
          </>
        )}
      </Card>
    </>
  );
}

type Row = { userId: string; name: string; progress?: PmQuestProgressView };

/**
 * Every active user gets a row (to record a count), and so does anyone who has progress. A user who is archived is not in
 * the user list: their row shows the User ID.
 */
function rowsFor(quest: QuestView, users: { userId: string; name: string }[], progress: PmQuestProgressView[]): Row[] {
  const byUser = new Map(progress.filter((p) => p.questId === quest.id).map((p) => [p.userId, p]));
  const rows: Row[] = users
    .map((u) => ({ userId: u.userId, name: u.name, progress: byUser.get(u.userId) }));
  const listed = new Set(rows.map((r) => r.userId));
  for (const p of byUser.values()) if (!listed.has(p.userId)) rows.push({ userId: p.userId, name: p.userId, progress: p });
  return rows;
}

function CreateQuestCard({ onCreated }: { onCreated: () => void }) {
  const toast = useToast();
  const week = weekStartOf(todayISO());
  const [form, setForm] = useState({ name: "", description: "", target: 3, reward: 20, startDate: week, endDate: addDays(week, 6) });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    const result = await createQuest(form);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setError("");
    setForm({ ...form, name: "", description: "" });
    toast("Quest created.");
    onCreated();
  }

  return (
    <Card title="Create weekly quest">
      <div className="space-y-3">
        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            {error}
          </div>
        )}
        <Field label="Name" htmlFor="qn">
          <Input id="qn" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Goal" htmlFor="qd">
          <Textarea id="qd" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Target" htmlFor="qt">
            <Input id="qt" type="number" min={1} value={form.target} onChange={(e) => setForm({ ...form, target: Number(e.target.value) })} />
          </Field>
          <Field label="Reward (XP)" htmlFor="qr">
            <Input id="qr" type="number" min={0} value={form.reward} onChange={(e) => setForm({ ...form, reward: Number(e.target.value) })} />
          </Field>
          <Field label="Start" htmlFor="qs">
            <Input id="qs" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          </Field>
          <Field label="End" htmlFor="qe">
            <Input id="qe" type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
          </Field>
        </div>
        <Button className="w-full" loading={busy} onClick={submit}>
          Create quest
        </Button>
      </div>
    </Card>
  );
}

function QuestProgress({ quest, rows, onChanged }: { quest: QuestView; rows: Row[]; onChanged: (paid: boolean) => void }) {
  return (
    <div className="mb-5">
      <p className="font-medium">
        {quest.name}{" "}
        <span className="text-sm font-normal text-muted">
          · target {quest.target} · +{quest.reward} XP · {formatDate(quest.startDate)} – {formatDate(quest.endDate)}
        </span>
      </p>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No users yet.</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {rows.map((row) => (
            <ProgressRow key={row.userId} quest={quest} row={row} onChanged={onChanged} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ProgressRow({ quest, row, onChanged }: { quest: QuestView; row: Row; onChanged: (paid: boolean) => void }) {
  const toast = useToast();
  const [count, setCount] = useState(String(row.progress?.count ?? 0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    const result = await recordAndVerify(quest.id, row.userId, Number(count));
    setBusy(false);
    if (!result.ok || !result.data) return setError(result.ok ? "Something went wrong. Try again." : result.error);
    setError("");
    const outcome = result.data;
    if (outcome.paid) toast(`Verified: +${outcome.amount} XP paid to ${row.name}.`);
    else if (outcome.reason === "BELOW_TARGET") toast(`Recorded ${outcome.count} of ${outcome.target}: below the target, so no XP.`);
    else toast("Already paid: no more XP for this quest.");
    onChanged(outcome.paid);
  }

  return (
    <li className="flex flex-wrap items-center gap-3 text-sm">
      <span className="w-40">{row.name}</span>
      <Input aria-label={`Count for ${row.name}`} type="number" min={0} className="w-20" value={count} onChange={(e) => setCount(e.target.value)} />
      <Button size="sm" variant="secondary" loading={busy} onClick={save}>
        Record and verify
      </Button>
      <span className="text-xs text-muted">{row.progress?.verifiedAt ? `verified ${formatDate(row.progress.verifiedAt)}` : "not verified"}</span>
      {error && (
        <span role="alert" className="text-xs text-red-700">
          {error}
        </span>
      )}
    </li>
  );
}
