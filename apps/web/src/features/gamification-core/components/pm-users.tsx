"use client";

// The PM's users list: XP, level and streak, with a manual XP change, a streak freeze and a Special badge award.
// Nothing here decides a rule: the API checks every change and the dialog shows its message. A PM reads every active
// user and gets the buttons for every user.

import { useEffect, useState } from "react";
import type { FreezeSource, PmBadgeView, PmGrowthSummaryRow } from "@bs23/contracts";
import { adjustXp, awardBadge, grantStreakFreeze } from "../api";
import { usePmBadges, usePmGrowthSummary } from "../hooks";
import { Answer, ChangeDialog } from "./shared";
import { Button, Card, EmptyState, ErrorState, Field, Input, Select, Table, Td, Textarea } from "@/components/ui/ui";
import { todayISO } from "@/lib/utils";

type Change = "adjust" | "freeze" | "badge";

type DialogProps = {
  user: PmGrowthSummaryRow;
  onClose: () => void;
  /** Called after every answer of the API, so the lists show what the API has now. */
  onAnswer: () => void;
};

function AdjustDialog({ user, onClose, onAnswer, onXpChanged }: DialogProps & { onXpChanged?: () => void }) {
  const [amount, setAmount] = useState("0");
  const [reason, setReason] = useState("");

  async function send() {
    // An empty box is not 0: it reaches the API as no number, and the API refuses it.
    const result = await adjustXp({ userId: user.userId, amount: amount.trim() === "" ? Number.NaN : Number(amount), reason });
    if (result.ok) onXpChanged?.();
    return result;
  }

  return (
    <ChangeDialog title={`Adjust XP — ${user.name}`} confirmLabel="Save adjustment" savedText="Adjustment saved." send={send} onClose={onClose} onAnswer={onAnswer}>
      <p className="text-sm text-muted">Current total: {user.awardedXp} XP</p>
      <Field label="Amount (negative to deduct)" htmlFor="aa">
        <Input id="aa" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label="Reason" htmlFor="ar" required>
        <Textarea id="ar" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </ChangeDialog>
  );
}

function FreezeDialog({ user, onClose, onAnswer }: DialogProps) {
  const [date, setDate] = useState(todayISO());
  const [source, setSource] = useState<FreezeSource>("LEAVE");
  const [reason, setReason] = useState("");

  return (
    <ChangeDialog
      title={`Private streak freeze — ${user.name}`}
      confirmLabel="Grant"
      savedText="Streak freeze granted."
      send={() => grantStreakFreeze({ userId: user.userId, date, source, reason })}
      onClose={onClose}
      onAnswer={onAnswer}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date" htmlFor="fd">
          <Input id="fd" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Source" htmlFor="fs">
          <Select id="fs" value={source} onChange={(e) => setSource(e.target.value as FreezeSource)}>
            <option value="LEAVE">Approved leave</option>
            <option value="HOLIDAY">Holiday</option>
          </Select>
        </Field>
      </div>
      <Field label="Reason (private)" htmlFor="fr" required>
        <Textarea id="fr" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </ChangeDialog>
  );
}

function BadgeDialog({ user, badges, onClose, onAnswer }: DialogProps & { badges: PmBadgeView[] }) {
  const [badgeId, setBadgeId] = useState(badges[0].badgeId);
  const [evidence, setEvidence] = useState("");

  return (
    <ChangeDialog
      title={`Award badge — ${user.name}`}
      confirmLabel="Award"
      savedText="Badge awarded."
      send={() => awardBadge(badgeId, { userId: user.userId, evidence })}
      onClose={onClose}
      onAnswer={onAnswer}
    >
      <Field label="Badge" htmlFor="bb">
        <Select id="bb" value={badgeId} onChange={(e) => setBadgeId(e.target.value)}>
          {badges.map((b) => (
            <option key={b.badgeId} value={b.badgeId}>
              {b.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Evidence" htmlFor="be" hint="The user can read this. Do not write private notes here." required>
        <Textarea id="be" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
      </Field>
    </ChangeDialog>
  );
}

export type PmUsersProps = {
  /** Called after a saved XP adjustment, so the page can reload whatever else shows XP. */
  onXpChanged?: () => void;
  /** A user to mark in the list (opened from a notice about that user). */
  focusUserId?: string | null;
};

export function PmUsers({ onXpChanged, focusUserId }: PmUsersProps) {
  const users = usePmGrowthSummary();
  const badges = usePmBadges();
  const [open, setOpen] = useState<{ change: Change; user: PmGrowthSummaryRow } | null>(null);
  // Next.js keeps a visited page with its state and shows it again, perhaps to another account: close the dialog.
  useEffect(() => () => setOpen(null), []);

  // Only a Special badge that is not retired can be awarded by hand.
  const manualBadges = (badges.data ?? []).filter((b) => b.kind === "SPECIAL" && b.retiredAt === null);
  // The dialog shows the newest row, so the total it names is right after a reload.
  const dialog = open && { user: users.data?.find((u) => u.userId === open.user.userId) ?? open.user, onClose: () => setOpen(null), onAnswer: users.reload };

  return (
    <>
      <Card title="User XP" description="Manual adjustments never take a total below zero.">
        {badges.error && <ErrorState message={badges.error} onRetry={badges.reload} />}
        <Answer read={users}>
          {(rows) =>
            rows.length === 0 ? (
              <EmptyState title="No users yet." />
            ) : (
              <Table head={["User", "XP", "Level", "Streak", ""]}>
                {rows.map((u) => (
                  <tr key={u.userId} className={u.userId === focusUserId ? "bg-amber-50" : undefined} aria-current={u.userId === focusUserId ? "true" : undefined}>
                    <Td className="font-medium">{u.name}</Td>
                    <Td>
                      {u.awardedXp}
                      {u.pendingXp !== 0 && <span className="block text-xs text-muted">{u.pendingXp} pending</span>}
                    </Td>
                    <Td>{u.level ?? "—"}</Td>
                    <Td>{u.streak.current} d</Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="secondary" onClick={() => setOpen({ change: "adjust", user: u })}>
                          Adjust
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setOpen({ change: "freeze", user: u })}>
                          Streak freeze
                        </Button>
                        {manualBadges.length > 0 && (
                          <Button size="sm" variant="ghost" onClick={() => setOpen({ change: "badge", user: u })}>
                            Badge
                          </Button>
                        )}
                      </div>
                    </Td>
                  </tr>
                ))}
              </Table>
            )
          }
        </Answer>
      </Card>

      {dialog && open.change === "adjust" && <AdjustDialog {...dialog} onXpChanged={onXpChanged} />}
      {dialog && open.change === "freeze" && <FreezeDialog {...dialog} />}
      {dialog && open.change === "badge" && manualBadges.length > 0 && <BadgeDialog {...dialog} badges={manualBadges} />}
    </>
  );
}
