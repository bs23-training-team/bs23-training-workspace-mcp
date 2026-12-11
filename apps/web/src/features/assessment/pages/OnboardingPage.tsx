"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { QuestionSetStatusResponse } from "@bs23/contracts";
import { Alert, Button, Card, Loading } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { api, ApiError, assessmentError, currentAssessment, intakePath, type Answer, type Assessment, type Question, type Timer } from "../api";
import { IntakeForm } from "../components/intake-form";
import { SkillQuiz } from "../components/skill-quiz";
import { SubmittedAssessmentResults } from "./AssessmentResults";
import { emptyIntake, toIntake } from "../intake-adapter";
import { questionSetNotice } from "../question-set-notice";

const QUESTION_SET_CHECK_MS = 30_000;
const steps = ["About you", "Skills assessment", "Skill analysis"];

function notifySubmission() {
  window.dispatchEvent(new Event("assessment:submitted"));
}

export default function OnboardingPage() {
  const [assessment, setAssessment] = useState<Assessment | null>();
  const [intake, setIntake] = useState(emptyIntake);
  const attemptId = useRef<string | null>(null);
  const [exam, setExam] = useState<{ questions: Question[]; answers: Record<string, Answer>; timer: Timer }>();
  const [busy, setBusy] = useState(false);
  const [confirmStart, setConfirmStart] = useState(false);
  const [showPending, setShowPending] = useState(false);
  const [analysisDone, setAnalysisDone] = useState(false);
  const [error, setError] = useState("");
  const [signInNeeded, setSignInNeeded] = useState(false);
  const [preparationError, setPreparationError] = useState("");
  const [waitingForPm, setWaitingForPm] = useState(false);

  const showError = useCallback((cause: unknown) => {
    setError(assessmentError(cause));
    setSignInNeeded(cause instanceof ApiError && (cause.status === 401 || cause.status === 403));
  }, []);

  const refresh = useCallback(async () => {
    const current = await currentAssessment();
    const currentId = current?.id ?? null;
    if (attemptId.current !== currentId) {
      attemptId.current = currentId;
      setIntake(emptyIntake());
      setShowPending(false);
    }
    if (current?.status === "IN_PROGRESS") {
      const path = intakePath(current.id);
      try {
        const timer = await api<Timer>(path + "/timer");
        if (timer.remainingMs <= 0) {
          await api(path + "/submit", "POST");
          notifySubmission();
          setAssessment(await currentAssessment());
          return;
        }
        const [{ questions }, { answers }] = await Promise.all([
          api<{ questions: Question[] }>(path + "/question-set"),
          api<{ answers: { questionId: string; answer: Answer }[] }>(path + "/answers"),
        ]);
        setExam({ questions, answers: Object.fromEntries(answers.map((item) => [item.questionId, item.answer])), timer });
      } catch (cause) {
        if (!(cause instanceof ApiError) || cause.status !== 409) throw cause;
        const latest = await currentAssessment();
        if (latest?.status === "IN_PROGRESS") {
          const timer = await api<Timer>(path + "/timer");
          if (timer.remainingMs > 0) throw cause;
          await api(path + "/submit", "POST");
          notifySubmission();
          setAssessment(await currentAssessment());
          return;
        }
        if (latest?.status === "SUBMITTED") notifySubmission();
        setAssessment(latest);
        return;
      }
    }
    setAssessment(current);
  }, []);
  useEffect(() => {
    void Promise.resolve().then(refresh).catch(showError);
  }, [refresh, showError]);

  const preparingId = assessment?.status === "READY_TO_START" &&
    assessment.intake && !assessment.questionsGeneratedAt ? assessment.id : undefined;
  useEffect(() => {
    if (!preparingId) return;
    let active = true;
    const check = () => {
      if (document.hidden) return;
      void api<QuestionSetStatusResponse>(intakePath(preparingId) + "/question-set", "POST")
        .then((answer) => {
          if (!active) return;
          setPreparationError("");
          setWaitingForPm(answer.status === "WAITING_FOR_PM");
          return refresh();
        })
        .catch((cause: unknown) => {
          if (active) setPreparationError(assessmentError(cause));
        });
    };
    check();
    const interval = window.setInterval(check, QUESTION_SET_CHECK_MS);
    return () => { active = false; window.clearInterval(interval); };
  }, [preparingId, refresh]);

  async function action(work: () => Promise<void>) {
    setBusy(true); setError("");
    setSignInNeeded(false);
    try { await work(); }
    catch (cause) { showError(cause); }
    finally { setBusy(false); }
  }

  const errorAlert = error ? (
    <Alert tone="red">
      <p>{error}</p>
      {signInNeeded && <Link className="mt-2 inline-block underline" href="/login">Sign in as a trainee</Link>}
    </Alert>
  ) : null;
  if (assessment === undefined) return errorAlert ?? <Loading label="Loading assessment…" />;
  if (assessment?.status === "IN_PROGRESS" && exam) {
    return <SkillQuiz key={assessment.id} id={assessment.id} {...exam} onSubmitted={refresh} onManualSubmit={notifySubmission} />;
  }
  const needsIntake = !assessment || (assessment.version > 1 && assessment.intake === null);
  // Step 3 turns green once the grade, the skill analysis and the course suggestions all exist.
  const step = assessment?.status === "SUBMITTED" ? (analysisDone ? 3 : 2) : needsIntake ? 0 : 1;
  return <div className="mx-auto max-w-4xl">
    <h1 className="text-2xl font-semibold">{assessment && assessment.version > 1 ? "Retake " + (assessment.version - 1) : "Initial skill assessment"}</h1>
    <ol className="my-6 grid grid-cols-3 gap-2" aria-label="Progress">{steps.map((label, index) => (
      <li key={label} className="flex items-center gap-2" aria-current={index === step ? "step" : undefined}>
        <span className={cn("flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold", index < step ? "bg-emerald-500 text-white" : index === step ? "bg-brand-600 text-white" : "bg-slate-200 text-slate-600")}>
          {index < step ? <Check className="h-4 w-4" /> : index + 1}
        </span><span className="text-sm">{label}</span>
      </li>
    ))}</ol>
    {errorAlert}
    {needsIntake && <form className="space-y-5" onSubmit={(event) => {
      event.preventDefault();
      void action(async () => {
        if (assessment) await api(intakePath(assessment.id) + "/retake-intake", "PUT", toIntake(intake));
        else await api("assessment/intake", "POST", toIntake(intake));
        await refresh();
      });
    }}>
      <header>
        <h2 className="text-xl font-semibold">Step 1 — About you</h2>
        <p className="mt-1 text-sm text-muted">Questions 5–7 repeat for each skill you select.</p>
      </header>
      <IntakeForm value={intake} onChange={setIntake} />
      <div className="flex justify-end border-t border-line pt-5">
        <Button type="submit" loading={busy}>Submit About you</Button>
      </div>
    </form>}
    {assessment?.status === "PENDING_CONFIGURATION" && !needsIntake && <Card title="About you submitted" description="Your PM sets the time and total marks.">
      <Button variant="secondary" loading={busy} onClick={() => void action(async () => {
        const latest = await currentAssessment();
        setShowPending(latest?.status === "PENDING_CONFIGURATION");
        if (latest?.status === "IN_PROGRESS") await refresh();
        else setAssessment(latest);
      })}>Check status</Button>
      {showPending && <p role="status" className="mt-3 text-sm text-muted">Pending — waiting for your PM to set the time and total marks.</p>}
    </Card>}
    {assessment?.status === "READY_TO_START" && !needsIntake && <Card title="Step 2 — Skills assessment" description={assessment.durationMin + " minutes · " + assessment.totalMarks + " marks"}>
      <p className="mb-4 text-sm text-muted">The server timer starts when you start the assessment. Written answers save automatically.</p>
      {preparingId && <div className="mb-4 space-y-2">
        <p role="status" className="text-sm text-muted">{questionSetNotice(waitingForPm)}</p>
        {preparationError && <Alert tone="red">{preparationError}</Alert>}
      </div>}
      <Button disabled={!assessment.questionsGeneratedAt} loading={busy} onClick={() => setConfirmStart(true)}>
        Start assessment
      </Button>
      <Dialog
        open={confirmStart && !!assessment.questionsGeneratedAt}
        title="Before you start"
        onClose={() => setConfirmStart(false)}
        footer={<Button onClick={() => {
          setConfirmStart(false);
          void action(async () => {
            await api(intakePath(assessment.id) + "/start", "POST");
            await refresh();
          });
        }}>Start exam</Button>}
      >
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-muted">Time allowed</dt>
              <dd className="font-semibold">{assessment.durationMin} minutes</dd>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-muted">Total marks</dt>
              <dd className="font-semibold">{assessment.totalMarks}</dd>
            </div>
          </dl>
          <div>
            <p className="font-semibold">Proctoring rules</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>Stay on the assessment tab and keep the window focused.</li>
              <li>Do not copy question text.</li>
              <li>Type written answers directly without pasting.</li>
            </ul>
            <p className="mt-2 text-muted">These events are recorded for the PM to review.</p>
          </div>
          <p>The timer starts when you select Start exam. Written answers save automatically as you type.</p>
        </div>
      </Dialog>
    </Card>}
    {assessment?.status === "SUBMITTED" && <SubmittedAssessmentResults assessment={assessment} onReady={() => setAnalysisDone(true)} />}
  </div>;
}
