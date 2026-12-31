"use client";

// The PM's badges card: every badge with who holds it; create, retire and revoke through the API. Nothing here
// decides a rule: the API checks every change and the screen shows its message. A PM sees every holder and can
// revoke from any user of the workspace.

import { useEffect, useState } from "react";
import type { BadgeRuleType, PmBadgeAward, PmBadgeView } from "@bs23/contracts";
import { createBadge, retireBadge, revokeBadge } from "../api";
import { usePmBadges } from "../hooks";
import { Answer, ChangeDialog } from "./shared";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Table, Td, Textarea } from "@/components/ui/ui";

type AutomaticRule = Exclude<BadgeRuleType, "MANUAL">;

const RULE_LABEL: Record<AutomaticRule, string> = {
  ON_TIME_SPRINT_STREAK: "On-time sprint streak (days)",
  SPRINT_STREAK: "Sprint streak (days)",
  KUDOS_DISTINCT_SENDERS: "Kudos from different people",
};

type DialogProps = {
  onClose: () => void;
  /** Called after every answer of the API, so the card shows what the API has now. */
  onAnswer: () => void;
};

function createdText(awarded: number) {
  if (awarded === 0) return "Badge created.";
  return `Badge created and awarded to ${awarded} ${awarded === 1 ? "user" : "users"}.`;
}

function NewBadgeDialog({ onClose, onAnswer }: DialogProps) {
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("");
  const [criteria, setCriteria] = useState("");
  const [automatic, setAutomatic] = useState(true);
  const [ruleType, setRuleType] = useState<AutomaticRule>("ON_TIME_SPRINT_STREAK");
  const [threshold, setThreshold] = useState("5");

  function send() {
    // An empty box is not 0: it reaches the API as no number, and the API refuses it.
    const rule = automatic ? { ruleType, threshold: threshold.trim() === "" ? Number.NaN : Number(threshold) } : {};
    return createBadge({ name, icon, criteria, ...rule });
  }

  return (
    <ChangeDialog title="New badge" confirmLabel="Create" savedText={(data) => createdText(data?.awarded ?? 0)} send={send} onClose={onClose} onAnswer={onAnswer}>
      <Field label="Name" htmlFor="nbn" required>
        <Input id="nbn" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Icon" htmlFor="nbi" hint="One emoji." required>
        <Input id="nbi" value={icon} onChange={(e) => setIcon(e.target.value)} />
      </Field>
      <Field label="Criteria" htmlFor="nbc" required>
        <Textarea id="nbc" value={criteria} onChange={(e) => setCriteria(e.target.value)} />
      </Field>
      <Field label="How it is awarded" htmlFor="nba">
        <Select id="nba" value={automatic ? "AUTO" : "MANUAL"} onChange={(e) => setAutomatic(e.target.value === "AUTO")}>
          <option value="AUTO">Automatic, when a rule is met</option>
          <option value="MANUAL">Manual, a PM awards it</option>
        </Select>
      </Field>
      {automatic && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Rule" htmlFor="nbr">
            <Select id="nbr" value={ruleType} onChange={(e) => setRuleType(e.target.value as AutomaticRule)}>
              {(Object.keys(RULE_LABEL) as AutomaticRule[]).map((t) => (
                <option key={t} value={t}>
                  {RULE_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Threshold" htmlFor="nbt" required>
            <Input id="nbt" type="number" min={1} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          </Field>
        </div>
      )}
    </ChangeDialog>
  );
}

function RevokeDialog({ badgeName, award, onClose, onAnswer }: DialogProps & { badgeName: string; award: PmBadgeAward }) {
  const [reason, setReason] = useState("");

  return (
    <ChangeDialog
      title={`Revoke badge — ${award.userName}`}
      confirmLabel="Revoke"
      savedText="Badge revoked. It will not be awarded to this user again."
      send={() => revokeBadge(award.awardId, { reason })}
      onClose={onClose}
      onAnswer={onAnswer}
    >
      <p className="text-sm">
        {badgeName}: the award stays on record and this badge is not given to this user again.
      </p>
      <Field label="Reason" htmlFor="rvr" required>
        <Textarea id="rvr" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </ChangeDialog>
  );
}

function Holders({ awards, onRevoke }: { awards: PmBadgeAward[]; onRevoke: (award: PmBadgeAward) => void }) {
  if (awards.length === 0) return "—";
  return (
    <ul className="space-y-1.5">
      {awards.map((a) => (
        <li key={a.awardId}>
          <span className={a.revokedAt ? "line-through" : ""}>{a.userName}</span>{" "}
          {a.revokedAt ? (
            <span className="text-xs text-red-700" title={a.revokeReason ?? undefined}>
              revoked
            </span>
          ) : (
            <button type="button" aria-label={`Revoke from ${a.userName}`} className="text-xs font-medium text-red-700 hover:underline" onClick={() => onRevoke(a)}>
              Revoke
            </button>
          )}
          {/* Any PM sees the evidence of every award in the workspace. */}
          {a.evidence !== null && <span className="block max-w-xs break-words text-xs text-muted">{a.evidence}</span>}
        </li>
      ))}
    </ul>
  );
}

type Open = { change: "create" } | { change: "revoke"; badgeName: string; award: PmBadgeAward };

export function PmBadges() {
  const badges = usePmBadges();
  const toast = useToast();
  const [open, setOpen] = useState<Open | null>(null);
  const [retiring, setRetiring] = useState<string | null>(null);
  // Next.js keeps a visited page with its state and shows it again, perhaps to another account: close the dialog.
  useEffect(() => () => setOpen(null), []);

  async function retire(badge: PmBadgeView) {
    setRetiring(badge.badgeId);
    const result = await retireBadge(badge.badgeId);
    setRetiring(null);
    badges.reload();
    if (!result.ok) return toast(result.error, "error");
    toast(`${badge.name} retired.`);
  }

  const dialog = { onClose: () => setOpen(null), onAnswer: badges.reload };

  return (
    <>
      <Card
        title="Badges"
        action={
          <Button size="sm" onClick={() => setOpen({ change: "create" })}>
            New badge
          </Button>
        }
      >
        <Answer read={badges}>
          {(rows) =>
            rows.length === 0 ? (
              <EmptyState title="No badges yet." />
            ) : (
              <Table head={["Badge", "Awarded", "Criteria", "Earned by", ""]}>
                {rows.map((b) => (
                  <tr key={b.badgeId} className={b.retiredAt ? "opacity-60" : ""}>
                    <Td className="font-medium">
                      <span aria-hidden>{b.icon}</span> {b.name}
                      {b.retiredAt && (
                        <Badge tone="gray" className="ml-2">
                          Retired
                        </Badge>
                      )}
                    </Td>
                    <Td>
                      {b.rule ? <Badge tone="blue">Automatic · {b.rule.threshold}</Badge> : <Badge tone="amber">Manual</Badge>}
                      {b.rule && b.rule.type !== "MANUAL" && <p className="mt-1 text-xs text-muted">{RULE_LABEL[b.rule.type]}</p>}
                    </Td>
                    <Td className="max-w-md whitespace-normal text-sm">{b.criteria}</Td>
                    <Td className="whitespace-normal text-sm">
                      <Holders awards={b.awards} onRevoke={(award) => setOpen({ change: "revoke", badgeName: b.name, award })} />
                    </Td>
                    <Td>
                      {!b.retiredAt && (
                        <Button size="sm" variant="ghost" loading={retiring === b.badgeId} disabled={retiring !== null} onClick={() => retire(b)}>
                          Retire
                        </Button>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            )
          }
        </Answer>
      </Card>

      {open?.change === "create" && <NewBadgeDialog {...dialog} />}
      {open?.change === "revoke" && <RevokeDialog {...dialog} badgeName={open.badgeName} award={open.award} />}
    </>
  );
}
