"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FinalAssessmentRule, FinalAssessmentSavedAnswer, UserFinalAssessmentItem, UserFinalAssessmentView } from "@bs23/contracts";
import { Alert, Badge, Button, Card, ErrorState, Loading, PageHeader, Table, Td, Textarea } from "@/components/ui/ui";
import { assessmentTitle } from "../period-label";
import { formatDateTime } from "@/lib/utils";
import { getMyAssessment, listMyAssessments, recordMyEvent, saveMyAnswers, startMyAssessment, submitMyAssessment } from "../api";
import { TYPE_LABEL } from "../components/assessment-report";

const STATUS = {
  ASSIGNED: { label: "Ready to start", tone: "blue" },
  IN_PROGRESS: { label: "In progress", tone: "amber" },
  SUBMITTED: { label: "Handed in", tone: "green" },
} as const;

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
const newEventId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

/** The Progress Check the PM gave. The clock starts on Start; leaving the page, copying a question and pasting are recorded. */
export function MyFinalAssessmentPage() {
  const [items, setItems] = useState<UserFinalAssessmentItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<UserFinalAssessmentView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await listMyAssessments());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your assessments.");
    }
  }, []);
  useEffect(() => {
    let active = true;
    listMyAssessments().then(
      (r) => active && setItems(r),
      (e) => active && setError(e instanceof Error ? e.message : "Could not load your assessments."),
    );
    return () => {
      active = false;
    };
  }, []);

  async function start(id: string, resume: boolean) {
    setBusy(id);
    setError(null);
    try {
      const opened = resume ? await getMyAssessment(id) : await startMyAssessment(id);
      if (opened.status === "IN_PROGRESS" && opened.remainingMs === 0) {
        // The time ran out while the page was closed: hand it in now (a POST), then show the list.
        setView(await submitMyAssessment(id));
        await load();
        return;
      }
      setView(opened);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open the assessment.");
    } finally {
      setBusy(null);
    }
  }

  async function showResult(id: string) {
    setBusy(id);
    setError(null);
    try {
      setView(await getMyAssessment(id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open the result.");
    } finally {
      setBusy(null);
    }
  }

  function done() {
    setView(null);
    void load();
  }

  if (view && view.status === "IN_PROGRESS") return <Exam initial={view} onDone={done} />;

  return (
    <div className="space-y-6">
      <PageHeader title="My Progress Check" description="An assessment your PM gave you, or the final assessment of a course you finished. The clock starts when you press Start." />
      {error && <ErrorState message={error} onRetry={() => void load()} />}
      {!items && !error && <Loading label="Loading…" />}
      {view && view.status === "SUBMITTED" && !view.result && (
        <Alert tone="green">{view.courseId !== null ? "Submitted, waiting for the PM's review. You will have a notice when the result is ready." : "Handed in. Your PM will read the report."}</Alert>
      )}
      {view && view.result && (
        <Card title={`${assessmentTitle(view)}: your score ${view.result.score}%`} description="Confirmed by your PM.">
          <ol className="space-y-3">
            {view.result.items.map((t) => (
              <li key={t.questionId} className="rounded-lg bg-slate-50 p-3 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {t.questionId}. {t.question} <Badge tone="blue">{TYPE_LABEL[t.type] ?? t.type}</Badge> <Badge tone={t.score >= 70 ? "green" : t.score >= 40 ? "amber" : "red"}>{t.score}%</Badge>
                </p>
                {t.comment && <p className="mt-1 text-muted">{t.comment}</p>}
              </li>
            ))}
          </ol>
        </Card>
      )}
      {items && (
        <Card title="Your assessments">
          {items.length === 0 ? (
            <p className="text-sm text-muted">Nothing has been given to you.</p>
          ) : (
            <Table head={["Assessment", "Questions", "Time", "Given", "Status", ""]}>
              {items.map((i) => (
                <tr key={i.id}>
                  <Td>
                    {assessmentTitle(i)}{i.period !== "COURSE" && <span className="text-xs text-muted"> {i.periodStart} to {i.periodEnd}</span>}
                  </Td>
                  <Td>{i.questionCount}</Td>
                  <Td>{i.durationMin} min</Td>
                  <Td>{formatDateTime(i.assignedAt)}</Td>
                  <Td>
                    {i.courseId !== null && i.status === "SUBMITTED" ? (
                      i.score !== null ? (
                        <Badge tone="green">Your score: {i.score}%</Badge>
                      ) : (
                        <Badge tone="amber">Submitted, waiting for the PM&apos;s review</Badge>
                      )
                    ) : (
                      <Badge tone={STATUS[i.status].tone}>{STATUS[i.status].label}</Badge>
                    )}
                  </Td>
                  <Td>
                    {i.courseId !== null && i.score !== null && (
                      <Button size="sm" variant="secondary" loading={busy === i.id} onClick={() => void showResult(i.id)}>See result</Button>
                    )}
                    {i.status === "ASSIGNED" && (
                      <Button size="sm" loading={busy === i.id} onClick={() => start(i.id, false)}>Start</Button>
                    )}
                    {i.status === "IN_PROGRESS" && (
                      <Button size="sm" loading={busy === i.id} onClick={() => start(i.id, true)}>Continue</Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
          <p className="mt-3 text-xs text-muted">
            While you take it, the page records when you leave it, copy a question or paste into an answer. Your PM sees this in the report. It is handed in automatically when the time is over.
          </p>
        </Card>
      )}
    </div>
  );
}

function Exam({ initial, onDone }: { initial: UserFinalAssessmentView; onDone: () => void }) {
  const id = initial.id;
  const [answers, setAnswers] = useState<Record<number, FinalAssessmentSavedAnswer>>(() =>
    Object.fromEntries(initial.questions.map((q) => [q.id, initial.answers.find((a) => a.questionId === q.id) ?? { questionId: q.id, answer: "", selectedOption: null, secondsTaken: 0 }])),
  );
  const [remaining, setRemaining] = useState(initial.remainingMs ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const answersRef = useRef(answers);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  const focused = useRef<number | null>(null);
  const finished = useRef(false);
  const dirty = useRef(false);
  const deadline = useRef(0);
  useEffect(() => {
    deadline.current = Date.now() + (initial.remainingMs ?? 0);
  }, [initial.remainingMs]);

  const flush = useCallback(async () => {
    if (!dirty.current || finished.current) return;
    dirty.current = false;
    try {
      await saveMyAnswers(id, Object.values(answersRef.current));
    } catch {
      dirty.current = true;
    }
  }, [id]);

  const event = useCallback(
    (rule: FinalAssessmentRule, questionId?: number) => {
      if (finished.current) return;
      void recordMyEvent(id, { eventId: newEventId(), rule, ...(questionId !== undefined ? { questionId } : {}) }).catch(() => undefined);
    },
    [id],
  );

  const submit = useCallback(async () => {
    if (finished.current) return;
    finished.current = true;
    setSubmitting(true);
    try {
      await saveMyAnswers(id, Object.values(answersRef.current)).catch(() => undefined);
      await submitMyAssessment(id);
      onDone();
    } catch (e) {
      finished.current = false;
      setSubmitting(false);
      setError(e instanceof Error ? e.message : "Could not hand it in. Try again.");
    }
  }, [id, onDone]);

  // The clock, the seconds on the open question, and the autosave; auto-submit when the time is over.
  useEffect(() => {
    const t = window.setInterval(() => {
      const left = deadline.current - Date.now();
      setRemaining(left);
      const q = focused.current;
      if (q !== null) {
        setAnswers((a) => ({ ...a, [q]: { ...a[q]!, secondsTaken: a[q]!.secondsTaken + 1 } }));
        dirty.current = true;
      }
      if (left <= 0) void submit();
    }, 1000);
    const s = window.setInterval(() => void flush(), 8000);
    return () => {
      window.clearInterval(t);
      window.clearInterval(s);
    };
  }, [submit, flush]);

  // Leaving the page or the window.
  useEffect(() => {
    const away = () => event("AWAY", focused.current ?? undefined);
    const onVis = () => {
      if (document.hidden) away();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", away);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", away);
    };
  }, [event]);

  const set = (qid: number, patch: Partial<FinalAssessmentSavedAnswer>) => {
    dirty.current = true;
    setAnswers((a) => ({ ...a, [qid]: { ...a[qid]!, ...patch } }));
  };
  const answered = Object.values(answers).filter((a) => a.selectedOption !== null || a.answer.trim() !== "").length;

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">{assessmentTitle(initial)}</h2>
      <div className="sticky top-0 z-10 flex items-center justify-between rounded-lg border border-line bg-white px-4 py-3 shadow-sm">
        <span className="text-sm">
          {answered} of {initial.questions.length} answered
        </span>
        <Badge tone={remaining < 60_000 ? "red" : "blue"}>Time left {clock(remaining)}</Badge>
      </div>
      {error && <Alert tone="red">{error}</Alert>}
      <ol className="space-y-4">
        {initial.questions.map((q) => {
          const a = answers[q.id]!;
          return (
            <li key={q.id}>
              <Card>
                <div onCopy={() => event("QUESTION_COPY", q.id)}>
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {q.id}. <Badge tone="blue">{TYPE_LABEL[q.type] ?? q.type}</Badge> <Badge tone="gray">{q.topic}</Badge>
                  </p>
                  <p className="mt-2 whitespace-pre-wrap text-sm">{q.text}</p>
                </div>
                {q.type === "MCQ" ? (
                  <div className="mt-3 space-y-2" onFocus={() => (focused.current = q.id)}>
                    {q.options.map((o, i) => (
                      <label key={i} className="flex items-start gap-2 text-sm">
                        <input type="radio" name={`q${q.id}`} checked={a.selectedOption === i} onChange={() => set(q.id, { selectedOption: i })} />
                        {o}
                      </label>
                    ))}
                  </div>
                ) : (
                  <Textarea
                    className="mt-3"
                    rows={q.type === "THEORY" ? 5 : 9}
                    aria-label={`Answer ${q.id}`}
                    value={a.answer}
                    onFocus={() => (focused.current = q.id)}
                    onPaste={() => event("ANSWER_PASTE", q.id)}
                    onChange={(e) => set(q.id, { answer: e.target.value })}
                  />
                )}
              </Card>
            </li>
          );
        })}
      </ol>
      <div className="flex items-center gap-3">
        {!confirming ? (
          <Button onClick={() => setConfirming(true)} disabled={submitting}>Hand in</Button>
        ) : (
          <>
            <span className="text-sm">Hand in now? You cannot change the answers after.</span>
            <Button loading={submitting} onClick={() => void submit()}>Yes, hand in</Button>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={submitting}>Keep working</Button>
          </>
        )}
      </div>
    </div>
  );
}
