"use client";

import { useEffect, useState, type FC } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { Level, XpRules, XpRulesEdit } from "@bs23/contracts";
import { saveLevels, saveXpRules } from "../api";
import { useLevels, useXpRules } from "../hooks";
import { Alert, Button, Card, ErrorState, Field, Input, Loading } from "@/components/ui/ui";

type RuleName = Exclude<keyof XpRules, "updatedById">;

const RULE_LABELS: [RuleName, string][] = [
  ["verifiedModule", "Module completed XP"],
  ["verifiedModuleDailyCap", "Module completed daily cap"],
  ["onTimeSprint", "On-time sprint XP"],
  ["finalAssessment", "Progress Check XP"],
  ["kudos", "Kudos XP"],
  ["kudosSendLimitPerWeek", "Kudos send limit / week"],
  ["kudosCooldownDays", "Same-recipient cooldown (days)"],
  ["kudosReceivedCapPerWeek", "Kudos received cap (XP / week)"],
  ["streakMilestone", "Streak milestone XP"],
  ["streakMilestoneDays", "Streak milestone (days)"],
  ["pmReviewMultiplier", "PM review multiplier"],
  ["engagementDropAlertPct", "Engagement-drop alert (%)"],
  ["sprintCutoff", "Sprint cutoff (HH:MM)"],
];

/** What a rule does, shown under its box. Only the rules that are easy to misread have one. */
const RULE_HINTS: Partial<Record<RuleName, string>> = {
  verifiedModuleDailyCap:
    "The most module XP a trainee is awarded at once in one day. A module that would go over it is sent to the review queue with its full XP, and the module still counts as completed. 0 sends every module to review.",
  streakMilestone:
    "XP a trainee gets, added at once, each time their streak of on-time sprints reaches a multiple of the milestone days (5, 10, 15 ...). Each milestone is paid once per streak. 0 turns it off.",
  streakMilestoneDays: "How many working days in a row make one streak milestone.",
  engagementDropAlertPct:
    "Every Monday, each PM gets a notice about every trainee whose XP last week (Monday to Sunday) was at least this many percent lower than the week before. Nothing is sent when the week before had no XP. 0 reports any fall.",
  pmReviewMultiplier:
    "When you award XP that was waiting in the review queue (kudos, or module XP over the daily limit), the amount is multiplied by this number, rounded to a whole number and never less than 1. XP that is added at once is never multiplied. 1 leaves the amount as it is.",
};

type Message = { tone: "red" | "green"; text: string } | null;

/** What the boxes hold while the PM types: text, so that a box can be empty. */
type RuleDraft = Record<string, string>;
type LevelDraft = { name: string; minXp: string }[];

const toRuleDraft = (rules: XpRules): RuleDraft => Object.fromEntries(RULE_LABELS.map(([name]) => [name, String(rules[name])]));
const toLevelDraft = (levels: Level[]): LevelDraft => levels.map((l) => ({ name: l.name, minXp: String(l.minXp) }));

/** An empty box is not 0: it reaches the API as no number, and the API refuses it. */
const toNumber = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));

/**
 * The PM's unsaved typing; null means "show what the API has". Next.js keeps a visited page with its state and shows
 * it again, perhaps to another account, so the typing is forgotten when the page is left.
 */
function useDraft<T>() {
  const [draft, setDraft] = useState<T | null>(null);
  useEffect(() => () => setDraft(null), []);
  return [draft, setDraft] as const;
}

function RulesCard({ onMessage }: { onMessage: (message: Message) => void }) {
  const { data, error, reload } = useXpRules();
  const [draft, setDraft] = useDraft<RuleDraft>();
  const [saving, setSaving] = useState(false);

  async function save(saved: XpRules, shown: RuleDraft) {
    // Only what the PM changed is sent, so a rule saved meanwhile by someone else is not put back.
    const edit = Object.fromEntries(
      RULE_LABELS.filter(([name]) => shown[name] !== String(saved[name])).map(([name]) => [name, name === "sprintCutoff" ? shown[name] : toNumber(shown[name])]),
    ) as XpRulesEdit;
    setSaving(true);
    onMessage(null);
    const result = await saveXpRules(edit);
    setSaving(false);
    if (!result.ok) return onMessage({ tone: "red", text: result.error });
    if (result.data) setDraft(toRuleDraft(result.data));
    onMessage({ tone: "green", text: "XP rules saved." });
    reload();
  }

  function content() {
    if (!data) return error ? <ErrorState message={error} onRetry={reload} /> : <Loading />;
    const shown = draft ?? toRuleDraft(data);
    return (
      <>
        {error && <ErrorState message={error} onRetry={reload} />}
        <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2">
          {RULE_LABELS.map(([name, label]) => (
            <Field key={name} label={label} htmlFor={`r-${name}`} hint={RULE_HINTS[name]}>
              <Input id={`r-${name}`} type={name === "sprintCutoff" ? "time" : "number"} min={0} value={shown[name]} onChange={(e) => setDraft({ ...shown, [name]: e.target.value })} />
            </Field>
          ))}
        </fieldset>
        <div className="mt-4 flex justify-end">
          <Button loading={saving} onClick={() => save(data, shown)}>
            Save rules
          </Button>
        </div>
      </>
    );
  }

  return <Card title="XP rules">{content()}</Card>;
}

function LevelsCard({ onMessage }: { onMessage: (message: Message) => void }) {
  const { data, error, reload } = useLevels();
  const [draft, setDraft] = useDraft<LevelDraft>();
  const [saving, setSaving] = useState(false);

  async function save(shown: LevelDraft) {
    setSaving(true);
    onMessage(null);
    const result = await saveLevels(shown.map((l) => ({ name: l.name, minXp: toNumber(l.minXp) })));
    setSaving(false);
    if (!result.ok) return onMessage({ tone: "red", text: result.error });
    if (result.data) setDraft(toLevelDraft(result.data));
    onMessage({ tone: "green", text: "Levels saved." });
    reload();
  }

  function content() {
    if (!data) return error ? <ErrorState message={error} onRetry={reload} /> : <Loading />;
    const levels = draft ?? toLevelDraft(data);
    const change = (index: number, part: Partial<LevelDraft[number]>) => setDraft(levels.map((l, i) => (i === index ? { ...l, ...part } : l)));
    const nextMinXp = (Number(levels[levels.length - 1]?.minXp) || 0) + 500;
    return (
      <>
        {error && <ErrorState message={error} onRetry={reload} />}
        <fieldset disabled={saving}>
          <ul className="space-y-2">
            {levels.map((l, i) => (
              <li key={i} className="flex items-center gap-2">
                <Input aria-label={`Level ${i + 1} name`} value={l.name} onChange={(e) => change(i, { name: e.target.value })} />
                <Input aria-label={`Level ${i + 1} minimum XP`} type="number" min={0} className="w-32" value={l.minXp} onChange={(e) => change(i, { minXp: e.target.value })} />
                <Button size="sm" variant="ghost" aria-label="Remove level" disabled={levels.length <= 1} onClick={() => setDraft(levels.filter((_, j) => j !== i))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        </fieldset>
        <div className="mt-3 flex justify-between">
          <Button size="sm" variant="secondary" disabled={saving} onClick={() => setDraft([...levels, { name: "", minXp: String(nextMinXp) }])}>
            <Plus className="h-4 w-4" /> Add level
          </Button>
          <Button loading={saving} onClick={() => save(levels)}>
            Save levels
          </Button>
        </div>
      </>
    );
  }

  return (
    <Card title="Levels" description="Thresholds must start at 0 and increase.">
      {content()}
    </Card>
  );
}

/**
 * XP rules and levels form (PM Settings), read and saved through the API. The API checks every value and the screen
 * shows its message.
 */
export const XpRulesForm: FC = () => {
  const [message, setMessage] = useState<Message>(null);
  useEffect(() => () => setMessage(null), []);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <RulesCard onMessage={setMessage} />
      <LevelsCard onMessage={setMessage} />
      {message && (
        <div className="lg:col-span-2">
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      )}
      <div className="lg:col-span-2">
        <Alert tone="blue">No XP for raw commits, line counts, self-marked topics, provisional grades or disconnected integrations. No season resets.</Alert>
      </div>
    </div>
  );
};
