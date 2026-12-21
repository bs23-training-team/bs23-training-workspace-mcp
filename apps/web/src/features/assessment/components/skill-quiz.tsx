"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff } from "lucide-react";
import { Alert, Button, Field, Textarea } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { api, intakePath, type Answer, type Question, type Timer } from "../api";
import { QuestionText } from "./question-text";

function formatClock(seconds: number) {
  const value = Math.max(0, Math.ceil(seconds));
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60]
    .map((part) => String(part).padStart(2, "0")).join(":");
}

type EventRule = "AWAY" | "QUESTION_COPY" | "ANSWER_PASTE";

export function SkillQuiz({ id, questions, answers, timer, onSubmitted, onManualSubmit }: {
  id: string; questions: Question[]; answers: Record<string, Answer>; timer: Timer;
  onSubmitted: () => Promise<void>; onManualSubmit: () => void;
}) {
  const pageKey = "e03-question:" + id;
  const [page, setPage] = useState(() => {
    if (typeof window === "undefined") return 0;
    const stored = Number(sessionStorage.getItem(pageKey));
    return Number.isInteger(stored) && stored >= 0 && stored < questions.length ? stored : 0;
  });
  const [hideTime, setHideTime] = useState(false);
  const [remaining, setRemaining] = useState(timer.remainingMs);
  const [confirm, setConfirm] = useState(false);
  const [saved, setSaved] = useState(answers);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Written answers save themselves: a short pause after typing, leaving the box, or changing page.
  const [textStatus, setTextStatus] = useState<{ questionId: string; state: "saving" | "saved" | "failed" }>();
  const pending = useRef<{ questionId: string; text: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedRef = useRef(answers);
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const base = intakePath(id);
  const expired = remaining <= 0;

  useEffect(() => {
    const until = Date.now() + timer.remainingMs;
    const tick = setInterval(() => setRemaining(Math.max(0, until - Date.now())), 250);
    return () => clearInterval(tick);
  }, [timer]);
  useEffect(() => {
    if (!expired) return;
    const tick = setInterval(() => void onSubmitted().catch(() => {}), 1500);
    return () => clearInterval(tick);
  }, [expired, onSubmitted]);
  useEffect(() => {
    let away = document.hidden || !document.hasFocus();
    function presence(event: Event) {
      const next = event.type === "blur" || document.hidden || !document.hasFocus();
      if (next && !away) record("AWAY");
      away = next;
    }
    function record(rule: EventRule) {
      void api(base + "/proctoring", "POST", { rule, eventId: crypto.randomUUID() }).catch(() => {});
    }
    document.addEventListener("visibilitychange", presence);
    window.addEventListener("blur", presence);
    window.addEventListener("focus", presence);
    return () => {
      document.removeEventListener("visibilitychange", presence);
      window.removeEventListener("blur", presence);
      window.removeEventListener("focus", presence);
    };
  }, [base]);

  function report(rule: EventRule, questionId?: string) {
    void api(base + "/proctoring", "POST", { rule, questionId, eventId: crypto.randomUUID() }).catch(() => {});
  }
  /** Save the waiting written answer now. Resolves true when nothing is left unsaved. */
  function flushText(): Promise<boolean> {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    const job = pending.current;
    if (!job) return chain.current;
    pending.current = null;
    // One save at a time, in order, so an older answer can never overwrite a newer one.
    chain.current = chain.current.then(async () => {
      const empty = !job.text.trim();
      if (empty && !(job.questionId in savedRef.current)) {
        setTextStatus({ questionId: job.questionId, state: "saved" });
        return true;
      }
      // A failed save is tried again twice, three seconds apart, before the learner is told.
      for (let attempt = 0; attempt < 3; attempt++) {
        setTextStatus({ questionId: job.questionId, state: attempt ? "failed" : "saving" });
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 3000));
        try {
          const { answer: result } = await api<{ answer: Answer }>(
            base + "/answers/" + job.questionId, empty ? "DELETE" : "PUT", empty ? undefined : { text: job.text });
          setSaved((current) => {
            const next = { ...current };
            if (empty) delete next[job.questionId]; else next[job.questionId] = result;
            savedRef.current = next;
            return next;
          });
          setTextStatus({ questionId: job.questionId, state: "saved" });
          return true;
        } catch { /* try again */ }
      }
      setTextStatus({ questionId: job.questionId, state: "failed" });
      return false;
    });
    return chain.current;
  }
  function typeText(questionId: string, text: string) {
    setDrafts((current) => ({ ...current, [questionId]: text }));
    // A different box has its own waiting answer: send that one first.
    if (pending.current && pending.current.questionId !== questionId) void flushText();
    pending.current = { questionId, text };
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void flushText(), 1000);
  }
  function goToQuestion(index: number) {
    void flushText();
    sessionStorage.setItem(pageKey, String(index));
    setPage(index);
  }

  // Leaving the screen (time up, finish) must not drop an answer that is still waiting.
  useEffect(() => () => { void flushText(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function save(questionId: string, answer?: { selectedOptionId: string } | { text: string }) {
    if (pending.current?.questionId === questionId) {
      pending.current = null;
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    }
    await chain.current;
    setBusy(true); setError("");
    try {
      const { answer: result } = await api<{ answer: Answer }>(base + "/answers/" + questionId, answer ? "PUT" : "DELETE", answer);
      setSaved((current) => {
        const next = { ...current };
        if (answer) next[questionId] = result; else delete next[questionId];
        savedRef.current = next;
        return next;
      });
      if (!answer) setDrafts((current) => ({ ...current, [questionId]: "" }));
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function submit() {
    setBusy(true); setError("");
    try {
      if (!(await flushText())) throw new Error("Your last written answer could not be saved. Check your connection and try again.");
      await api(base + "/submit", "POST");
      onManualSubmit();
      await onSubmitted();
    }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); setConfirm(false); }
  }
  const item = questions[page];
  if (!item) return <Alert tone="amber">Questions are unavailable.</Alert>;
  const q = item.question;
  const written = drafts[q.id] ?? saved[q.id]?.text ?? "";
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-100">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <strong>Skill assessment</strong>
          <div className="flex items-center gap-2">
            <span role="timer" className="rounded border bg-white px-3 py-1.5 text-sm tabular-nums">
              {hideTime ? "Time hidden" : "Time left " + formatClock(remaining / 1000)}
            </span>
            <Button variant="secondary" size="sm" onClick={() => setHideTime((value) => !value)}>
              {hideTime ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />} {hideTime ? "Show" : "Hide"}
            </Button>
          </div>
        </div>
        {error && <Alert tone="red">{error}</Alert>}
        {expired && <Alert tone="amber">Time has ended. Waiting for submission.</Alert>}
        <div className="mt-4 grid gap-4 lg:grid-cols-[150px_1fr_220px]">
          <aside className="h-fit rounded-md bg-white p-3 text-xs shadow-sm">
            <p className="rounded-sm bg-brand-700 px-2 py-1 text-white">Question {page + 1}</p>
            <p className="mt-2">{saved[q.id] ? "Answered" : "Not yet answered"}</p>
            <p className="mt-1">Marked out of {item.marks}</p>
          </aside>
          <section className="rounded-md bg-white p-6 shadow-sm">
            <div onCopy={() => report("QUESTION_COPY")}>
              <QuestionText text={q.text} />
              {q.type === "MCQ" && <div role="radiogroup" aria-label="Answers" className="mt-5 space-y-2.5">
                {q.questionOptions.map((option, index) => (
                  <label key={option.id} className={cn("flex gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50", saved[q.id]?.selectedOptionId === option.id && "bg-brand-50")}>
                    <input type="radio" name={q.id} disabled={expired || busy} checked={saved[q.id]?.selectedOptionId === option.id}
                      onChange={() => void save(q.id, { selectedOptionId: option.id })} className="accent-brand-600" />
                    <span>{String.fromCharCode(97 + index)}. {option.text}</span>
                  </label>
                ))}
              </div>}
            </div>
            {q.type === "SHORT" && <div className="mt-5 space-y-2">
              <Field label="Written answer" htmlFor="written-answer">
                <Textarea id="written-answer" rows={8} maxLength={20_000} value={written} disabled={expired}
                  onPaste={() => report("ANSWER_PASTE", q.id)}
                  onBlur={() => void flushText()}
                  onChange={(event) => typeText(q.id, event.target.value)} />
              </Field>
              <p role="status" className="text-xs text-muted">
                {textStatus?.questionId !== q.id ? "Your answer saves automatically."
                  : textStatus.state === "saving" ? "Saving…"
                  : textStatus.state === "saved" ? "Saved"
                  : "Couldn't save yet — retrying. Keep this page open."}
              </p>
            </div>}
            {saved[q.id] && <Button variant="secondary" className="mt-3" disabled={expired || busy} onClick={() => void save(q.id)}>Clear answer</Button>}
            <div className="mt-8 flex justify-between">
              <Button variant="secondary" disabled={!page} onClick={() => goToQuestion(page - 1)}><ArrowLeft className="h-4 w-4" /> Previous page</Button>
              {page < questions.length - 1
                ? <Button onClick={() => goToQuestion(page + 1)}>Next page <ArrowRight className="h-4 w-4" /></Button>
                : <Button onClick={() => setConfirm(true)}>Finish attempt</Button>}
            </div>
          </section>
          <nav aria-label="Quiz navigation" className="h-fit rounded-md bg-white p-4 shadow-sm">
            <p className="mb-3 text-sm font-semibold">Quiz navigation</p>
            <div className="flex flex-wrap gap-2">{questions.map(({ question }, index) => (
              <button key={question.id} aria-current={index === page ? "step" : undefined} aria-label={"Question " + (index + 1)}
                onClick={() => goToQuestion(index)} className={cn("h-9 w-9 rounded-full border text-sm", index === page ? "bg-brand-700 text-white" : saved[question.id] ? "bg-emerald-500 text-white" : "bg-white text-slate-600")}>
                {index + 1}
              </button>
            ))}</div>
            <Button className="mt-4 w-full" variant="secondary" size="sm" onClick={() => setConfirm(true)}>Finish attempt</Button>
          </nav>
        </div>
      </div>
      <Dialog open={confirm} onClose={() => setConfirm(false)} title="Finish the attempt?"
        footer={<><Button variant="secondary" onClick={() => setConfirm(false)}>Keep working</Button><Button loading={busy} onClick={() => void submit()}>Submit all and finish</Button></>}>
        <p>Unanswered questions score zero.</p>
      </Dialog>
    </div>
  );
}
