"use client";

// Send kudos and read the kudos received, through the API. Nothing here decides a rule: the API checks the
// message, the category, the weekly limit, the cooldown and who may receive (only a user of the same type), and the panel
// shows the API's own message when it refuses. The sender only learns that the kudos was sent: whether the exchange is
// suspicious or the weekly cap cut the XP is not theirs to know, so this panel never says anything about XP.
//
// The picker lists the people the API offers (GET /directory/peers); the API checks the receiver again on sending.
//
// `refreshKey`: change it to make the panel read again.

import { useState } from "react";
import { KUDOS_CATEGORIES, type KudosCategory } from "@bs23/contracts";
import { Badge, Button, ErrorState, Field, Loading, Select, Textarea } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { cn, formatDate } from "@/lib/utils";
import { postKudos } from "../api";
import { useKudosLimits, useMyKudos, useMyUserId, usePeers } from "../hooks";
import { DesignCard } from "./design-card";

export type KudosPanelProps = {
  refreshKey?: number;
  /** The AWARDED XP of each received kudos, by kudos id (the page reads it from growth). */
  xpByKudos?: Record<string, number>;
};

const CATEGORY_LABEL: Record<KudosCategory, string> = {
  HELPFUL: "Helpful",
  GREAT_EXPLANATION: "Great explanation",
  TEAMWORK: "Teamwork",
};

export function KudosPanel({ refreshKey, xpByKudos = {} }: KudosPanelProps) {
  const toast = useToast();
  const limits = useKudosLimits(refreshKey);
  const peers = usePeers(refreshKey);
  const kudos = useMyKudos(refreshKey);
  const me = useMyUserId();
  const [form, setForm] = useState<{ toUserId: string; category: KudosCategory; message: string }>({ toUserId: "", category: "HELPFUL", message: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false); // the receiver and message fields open on "Send kudos"

  const readError = limits.error ?? peers.error ?? kudos.error ?? me.error;
  const retry = () => {
    limits.reload();
    peers.reload();
    kudos.reload();
    me.reload();
  };
  // The list holds the kudos sent and received: the received ones are those addressed to the signed-in user.
  const received = me.data === undefined ? [] : (kudos.data ?? []).filter((k) => k.toUserId === me.data).slice(0, 5);

  async function submit() {
    if (!writing) return setWriting(true);
    if (!form.toUserId) return setError("Choose a person."); // quick feedback only: the API decides everything else
    setBusy(true);
    const result = await postKudos(form);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setError("");
    setForm({ ...form, toUserId: "", message: "" });
    setWriting(false);
    toast("Kudos sent.");
    limits.reload(); // the weekly count changed
    kudos.reload();
  }

  const left = limits.data ? Math.max(0, limits.data.sendLimitPerWeek - limits.data.sentThisWeek) : 0;

  return (
    <DesignCard title="Peer kudos">
      {limits.data === undefined || peers.data === undefined ? (
        readError ? <ErrorState message={readError} onRetry={retry} /> : <Loading />
      ) : (
        <div className="space-y-3">
          {readError && <ErrorState message={readError} onRetry={retry} />}
          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {error}
            </div>
          )}
          {kudos.data === undefined || me.data === undefined ? (
            <p className="text-sm text-muted">{readError ? "Could not load your kudos." : "Loading…"}</p>
          ) : received.length === 0 ? (
            <p className="text-sm text-muted">No kudos received yet.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {received.map((k) => (
                <li key={k.id} className="flex items-center justify-between gap-2 py-3" title={`${CATEGORY_LABEL[k.category]} · ${formatDate(k.sentOn)}`}>
                  <span className="min-w-0 break-words">
                    {k.fromName}: {k.message}
                  </span>
                  {xpByKudos[k.id] ? <Badge tone="green">+{xpByKudos[k.id]} XP</Badge> : null}
                </li>
              ))}
            </ul>
          )}
          <div role="group" aria-label="Category" className="flex flex-wrap gap-2">
            {KUDOS_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={form.category === c}
                onClick={() => setForm({ ...form, category: c })}
                className={cn("rounded-full px-3 py-1 text-xs font-medium", writing && form.category === c ? "bg-brand-600 text-white" : "bg-brand-50 text-brand-700")}
              >
                {CATEGORY_LABEL[c]}
              </button>
            ))}
          </div>
          {writing && (
            <>
          <Field label="To" htmlFor="kt">
              <Select id="kt" value={form.toUserId} onChange={(e) => setForm({ ...form, toUserId: e.target.value })}>
                <option value="">Choose a person</option>
                {peers.data.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.name}
                  </option>
                ))}
              </Select>
          </Field>
          <Field label="Message" htmlFor="km">
            <Textarea id="km" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
          </Field>
            </>
          )}
          <p className="text-xs text-muted">
            {left} kudos left this week{writing && ` · ${limits.data.cooldownDays}-day cooldown per person`}
          </p>
          <div className="flex gap-2">
            <Button loading={busy} onClick={submit}>
              Send kudos
            </Button>
            {writing && (
              <Button
                variant="secondary"
                onClick={() => {
                  setWriting(false);
                  setError("");
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}
    </DesignCard>
  );
}
