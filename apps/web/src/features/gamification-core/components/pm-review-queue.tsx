"use client";

// The PM's review queue: pending and held XP, and the newest awards, read and decided through the API. Nothing here
// decides a rule: the API checks who may decide, which move is allowed and that there is a reason, and the screen
// shows its message. A PM reads every user's XP and gets the buttons for every user.

import { useEffect, useState } from "react";
import type { XpDecision, XpEventView } from "@bs23/contracts";
import { decideXp } from "../api";
import { useAwardedXp, type Loaded } from "../hooks";
import { Answer, SOURCE_LABEL } from "./shared";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, Card, EmptyState, Field, StatusBadge, Table, Td, Textarea } from "@/components/ui/ui";
import { formatDate } from "@/lib/utils";

const ACTION: Record<XpDecision, string> = { AWARDED: "Award", HELD: "Hold", REJECTED: "Reject", REVERSED: "Reverse" };

const RECENT_AWARDS = 10;

type Decision = { event: XpEventView; status: XpDecision; reason: string };

export type PmReviewQueueProps = {
  /** The page owns this read (`useWaitingXp`), because it also shows how many events are waiting. */
  waiting: Loaded<XpEventView[]>;
  /** Called after a decision is saved, so the page can reload whatever else shows XP. */
  onXpChanged?: () => void;
};

export function PmReviewQueue({ waiting, onXpChanged }: PmReviewQueueProps) {
  const awarded = useAwardedXp();
  const toast = useToast();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Next.js keeps a visited page with its state and shows it again, perhaps to another account: close the dialog.
  useEffect(() => () => setDecision(null), []);

  function start(event: XpEventView, status: XpDecision) {
    setError("");
    setDecision({ event, status, reason: status === "AWARDED" ? "Verified" : "" });
  }

  const close = () => {
    if (!saving) setDecision(null);
  };

  async function confirm({ event, status, reason }: Decision) {
    setSaving(true);
    const result = await decideXp(event.id, { status, reason });
    setSaving(false);
    // Read again after a refusal too: the event may have been decided meanwhile.
    waiting.reload();
    awarded.reload();
    if (!result.ok) return setError(result.error);
    setDecision(null);
    const multiplied = result.data && result.data.amount !== result.data.baseAmount;
    toast(multiplied ? `Decision saved. ${result.data?.baseAmount} XP × ${result.data?.multiplier} = ${result.data?.amount} XP awarded.` : "Decision saved.");
    onXpChanged?.();
  }

  return (
    <div className="space-y-6">
      <Card title="Pending and held XP" description="Pending XP is excluded from level and rank. Every decision needs a reason.">
        <Answer read={waiting}>
          {(events) =>
            events.length === 0 ? (
              <EmptyState title="You're all caught up." />
            ) : (
              <Table head={["User", "Source", "Evidence", "XP", "Date", "Status", ""]}>
                {/* Flagged events first; otherwise in the API's order (newest first). */}
                {[...events]
                  .sort((a, b) => Number(!!b.flag) - Number(!!a.flag))
                  .map((e) => (
                    <tr key={e.id}>
                      <Td className="font-medium">{e.userName}</Td>
                      <Td>
                        {SOURCE_LABEL[e.source]}
                        {e.flag && (
                          <Badge tone="red" className="ml-2">
                            {e.flag}
                          </Badge>
                        )}
                      </Td>
                      <Td className="max-w-xs whitespace-normal text-xs">{e.evidence}</Td>
                      <Td>{e.amount}</Td>
                      <Td>{formatDate(e.occurredOn)}</Td>
                      <Td>
                        <StatusBadge status={e.status === "HELD" ? "Held" : "Pending"} />
                      </Td>
                      <Td>
                        <div className="flex gap-1">
                          <Button size="sm" variant="success" onClick={() => start(e, "AWARDED")}>
                            Award
                          </Button>
                          {e.status !== "HELD" && (
                            <Button size="sm" variant="secondary" onClick={() => start(e, "HELD")}>
                              Hold
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" onClick={() => start(e, "REJECTED")}>
                            Reject
                          </Button>
                        </div>
                      </Td>
                    </tr>
                  ))}
              </Table>
            )
          }
        </Answer>
      </Card>

      <Card title="Recently awarded" description="Reverse an award with a reason if it was given in error.">
        <Answer read={awarded}>
          {({ events }) =>
            events.length === 0 ? (
              <EmptyState title="No awarded XP yet." />
            ) : (
              <Table head={["User", "Source", "XP", "Date", ""]}>
                {events.slice(0, RECENT_AWARDS).map((e) => (
                  <tr key={e.id}>
                    <Td>{e.userName}</Td>
                    <Td>{SOURCE_LABEL[e.source]}</Td>
                    <Td>{e.amount}</Td>
                    <Td>{formatDate(e.occurredOn)}</Td>
                    <Td>
                      <Button size="sm" variant="ghost" onClick={() => start(e, "REVERSED")}>
                        Reverse
                      </Button>
                    </Td>
                  </tr>
                ))}
              </Table>
            )
          }
        </Answer>
      </Card>

      <Dialog
        open={!!decision}
        onClose={close}
        title={decision ? `${ACTION[decision.status]} XP` : ""}
        footer={
          <>
            <Button variant="secondary" disabled={saving} onClick={close}>
              Cancel
            </Button>
            <Button loading={saving} onClick={() => decision && confirm(decision)}>
              Confirm
            </Button>
          </>
        }
      >
        {decision && (
          <>
            <p className="text-sm">
              {decision.event.userName} · {SOURCE_LABEL[decision.event.source]} · {decision.event.amount} XP
            </p>
            <p className="text-xs text-muted">Evidence: {decision.event.evidence}</p>
            <Field label="Reason" htmlFor="rr" required error={error}>
              <Textarea id="rr" disabled={saving} value={decision.reason} onChange={(e) => setDecision({ ...decision, reason: e.target.value })} />
            </Field>
          </>
        )}
      </Dialog>
    </div>
  );
}
