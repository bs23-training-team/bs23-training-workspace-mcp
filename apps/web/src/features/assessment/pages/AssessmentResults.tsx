"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { SubmittedAnswerReview } from "../components/submitted-answer-review";
import { QuestionText } from "../components/question-text";
import { useEffect, useRef, useState } from "react";
import type { ResultStateResponse, SuggestionsReason } from "@bs23/contracts";
import { Alert, Button, Card, Loading, Select } from "@/components/ui/ui";
import { api, ApiError, assessmentError, intakePath, type Assessment, type ProctorReport, type Recommendation, type Report, type Retake } from "../api";
import { RESULTS_POLL_MS, checkResults, resultsNotice, type ResultsWaiting } from "../results-notice";
import { suggestionsSentence } from "../suggestions-notice";

type ResultVersion = { id: string; version: number };

const MAX_GENERATE_TITLE_LENGTH = 100;

// The title is passed to the course page as a query parameter, so it is trimmed and
// encoded. A title that is missing or too long does not become a link.
function courseGenerateHref(title: string | null) {
  const trimmed = (title ?? "").trim();
  if (!trimmed || trimmed.length > MAX_GENERATE_TITLE_LENGTH) return null;
  return `/pm/courses?generate=${encodeURIComponent(trimmed)}`;
}

type Suggestions = { recommendations: Recommendation[]; suggestionsReason?: SuggestionsReason };

type Grade = {
  marksObtained: number;
  totalMarks: number;
};

async function readIfReady<T>(path: string) {
  try { return await api<T>(path); }
  catch (error) {
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
  }
}

export function LatestResults({ assessment }: { assessment: Assessment }) {
  const [latest, setLatest] = useState<ResultVersion | null>();
  const [showPrevious, setShowPrevious] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api<ResultVersion | null | undefined>(intakePath(assessment.id) + "/latest-result")
      .then((result) => { if (active) setLatest(result ?? null); })
      .catch((cause) => { if (active) setError(assessmentError(cause)); });
    return () => { active = false; };
  }, [assessment.id]);
  const submitted = assessment.status === "SUBMITTED";
  const previous = latest && latest.id !== assessment.id ? latest : null;
  const target = submitted && !showPrevious ? assessment : latest;
  return <>
    {error && <Alert tone="red">{error}</Alert>}
    {submitted && previous && <Button variant="secondary" onClick={() => setShowPrevious(value => !value)}>
      {showPrevious ? "View current result" : "View previous graded result"}
    </Button>}
    {target ? <Results key={target.id} attempt={target} current={submitted && target.id === assessment.id} />
      : latest === undefined && !error ? <Loading label="Loading assessment results…" />
      : !error && <Alert tone="blue">Submit the assessment to see your results.</Alert>}
  </>;
}

export function PmAssessmentResults({ assessment }: { assessment: ResultVersion }) {
  return <Results key={assessment.id} attempt={assessment} current manager canGenerate />;
}

export function SubmittedAssessmentResults({ assessment, onReady }: { assessment: ResultVersion; onReady?: () => void }) {
  return <Results key={assessment.id} attempt={assessment} current guided onReady={onReady} />;
}

export function UserAssessmentResults({ userId }: { userId: string }) {
  const [attempts, setAttempts] = useState<ResultVersion[]>();
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void api<ResultVersion[]>(`assessment/users/${encodeURIComponent(userId)}/submitted-attempts`)
      .then(items => { if (active) setAttempts(items); })
      .catch(cause => {
        if (active) setError(cause instanceof ApiError && cause.status === 404
          ? "This user was not found in your workspace."
          : assessmentError(cause));
      });
    return () => { active = false; };
  }, [userId]);

  if (error) return <Alert tone="red">{error}</Alert>;
  if (!attempts) return <Loading label="Loading assessment attempts…" />;
  const selected = attempts.find(item => item.id === selectedId) ?? attempts[0];
  if (!selected) return <Alert tone="blue">No submitted assessment attempts yet.</Alert>;
  return <div className="space-y-4">
    {attempts.length > 1 && <Select aria-label="Assessment attempt" value={selected.id} onChange={event => setSelectedId(event.target.value)}>
      {attempts.map(item => <option key={item.id} value={item.id}>Attempt {item.version}</option>)}
    </Select>}
    <PmAssessmentResults assessment={selected} />
  </div>;
}

const proctoringLabels = {
  AWAY: "Left the assessment tab or window",
  QUESTION_COPY: "Copied question text",
  ANSWER_PASTE: "Pasted into a written answer",
} as const;

function PmProctoringReport({ id }: { id: string }) {
  const [report, setReport] = useState<ProctorReport>();
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void api<ProctorReport>(intakePath(id) + "/proctoring")
      .then(value => { if (active) setReport(value); })
      .catch(cause => { if (active) setError(assessmentError(cause)); });
    return () => { active = false; };
  }, [id]);

  return <Card title="Proctoring report">
    {error && <Alert tone="red">{error}</Alert>}
    {!report && !error && <Loading label="Loading proctoring report…" />}
    {report && <>
      <dl className="grid gap-3 sm:grid-cols-3">
        {Object.entries(proctoringLabels).map(([rule, label]) => <div key={rule} className="rounded-lg bg-slate-50 p-3">
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="text-lg font-semibold">{report.counts[rule] ?? 0}</dd>
        </div>)}
      </dl>
      {report.events.length === 0 ? <p className="mt-3 text-sm text-muted">No proctoring events recorded.</p> :
        <ol className="mt-3 divide-y divide-slate-200">
          {report.events.map((event, index) => <li key={index} className="py-2">
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <span className="font-medium">{proctoringLabels[event.rule as keyof typeof proctoringLabels] ?? event.rule}</span>
              <time dateTime={event.occurredAt} className="text-muted">{new Date(event.occurredAt).toLocaleString()}</time>
            </div>
            {event.question && <QuestionText text={event.question.text} className="mt-1 text-sm text-muted" />}
          </li>)}
        </ol>}
    </>}
  </Card>;
}

function Results({ attempt, current, manager = false, canGenerate = false, guided = false, onReady }: { attempt: ResultVersion; current: boolean; manager?: boolean; canGenerate?: boolean; guided?: boolean; onReady?: () => void }) {
  const base = intakePath(attempt.id);
  const [grade, setGrade] = useState<Grade>();
  const [report, setReport] = useState<Report>();
  const [suggestions, setSuggestions] = useState<Recommendation[]>();
  const [suggestionsReason, setSuggestionsReason] = useState<SuggestionsReason>();
  const [retakes, setRetakes] = useState<Retake[]>([]);
  const router = useRouter();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [waiting, setWaiting] = useState<ResultsWaiting | null>(null);
  const running = useRef(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // No AI runs in these requests: they only report whether a Claude agent has saved the results yet.
    const check = async () => {
      try {
        const found = await checkResults({
          grade: () => api<ResultStateResponse<Grade>>(base + "/grade", "POST"),
          analysis: () => api<ResultStateResponse<{ analysis: Report }>>(base + "/skill-analysis", "POST"),
          suggestions: () => api<ResultStateResponse<Suggestions> & { suggestionsReason?: SuggestionsReason }>(base + "/recommendations", "POST"),
        });
        if (!active) return;
        if (found.grade) setGrade(found.grade);
        if (found.analysis) setReport(found.analysis.analysis);
        if (found.suggestions) { setSuggestions(found.suggestions.recommendations); setSuggestionsReason(found.suggestions.suggestionsReason); }
        else setSuggestionsReason(found.suggestionsReason);
        setWaiting(found.state === "READY" ? null : found.state);
        if (found.state !== "READY") timer = setTimeout(() => void check(), RESULTS_POLL_MS);
      } catch (cause) {
        if (active) setError(assessmentError(cause));
      }
    };
    void Promise.all([
      readIfReady<Grade>(base + (manager ? "/skill-results" : "/grade")).then(value => { if (active) setGrade(value); }),
      readIfReady<{ analysis: Report }>(base + "/skill-analysis").then(value => { if (active) setReport(value?.analysis); }),
      readIfReady<Suggestions>(base + "/recommendations").then(value => { if (active) { setSuggestions(value?.recommendations); setSuggestionsReason(value?.suggestionsReason); } }),
      current && !manager ? api<Retake[]>("assessment/retakes").then(value => { if (active) setRetakes(value); }) : undefined,
    ]).catch(cause => { if (active) setError(assessmentError(cause)); })
      .then(() => active ? check() : undefined)
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; clearTimeout(timer); };
  }, [base, current, manager]);

  async function run(label: string, work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setPending(label);
    setError("");
    try { await work(); }
    catch (cause) { setError(assessmentError(cause)); }
    finally { running.current = false; setPending(""); }
  }

  const everythingReady = !!grade && !!report && !!suggestions;
  useEffect(() => { if (everythingReady) onReady?.(); }, [everythingReady, onReady]);

  const retakePending = retakes.some(item => item.status === "PENDING" || item.status === "APPROVED");
  const notice = waiting && <Alert tone="blue">{suggestionsReason === "WAITING_FOR_AGENT" || suggestionsReason === "WAITING_FOR_PM" ? suggestionsSentence(suggestionsReason, manager) : resultsNotice(waiting, manager)}</Alert>;
  if (guided && loading) return <Loading label="Checking assessment results…" />;
  if (guided && !everythingReady) return <div className="space-y-3">
    {error && <Alert tone="red">{error}</Alert>}
    {notice}
  </div>;
  return <div className="space-y-4">
    {error && <Alert tone="red">{error}</Alert>}
    <Card title={`Attempt ${attempt.version}`}>
      {(grade ?? report) && <p className="text-3xl font-bold">{(grade ?? report)?.marksObtained} / {(grade ?? report)?.totalMarks}</p>}
      {report && ([["Strengths", report.strengths], ["Practice", report.practice]] as const)
        .filter(([, skills]) => skills.length > 0)
        .map(([label, skills]) => <section key={label} className="my-4">
          <h3 className="font-semibold">{label}</h3>
          <ul className="space-y-2">{skills.map(skill => <li key={skill.skillId} className="rounded-lg bg-slate-50 p-3">
            <strong>{skill.name}</strong>{skill.percentage !== null && ` · ${skill.percentage}%`}<p>{skill.comment}</p>
          </li>)}</ul>
        </section>)}
      {current && !everythingReady && notice}
    </Card>
    {manager && <PmProctoringReport id={attempt.id} />}
    <SubmittedAnswerReview id={attempt.id} manager={manager} graded={!!grade} />
    {suggestions && <Card title="Course suggestions">
      {suggestions.length === 0 && <p>{suggestionsSentence(suggestionsReason, manager)}</p>}
      {suggestions.map(item => {
        // Only a PM can start the generation, and only a course proposal has no course yet.
        const generateHref = canGenerate && item.courseId === null ? courseGenerateHref(item.title) : null;
        return <div key={item.id} className="mb-2 rounded-lg bg-slate-50 p-3">
          <h3 className="font-semibold">{generateHref
            ? <Link href={generateHref} className="cursor-pointer underline underline-offset-2 hover:text-brand-600">{item.title}</Link>
            : item.title}</h3><p>{item.skill} · {item.courseId ? "In catalog" : "Course proposal"}</p><p>{item.reason}</p>
          {generateHref && <p className="mt-1 text-xs text-muted">Generate this course</p>}
        </div>;
      })}
    </Card>}
    {!manager && current && grade && <Card title="Retake">
      <Button variant="secondary" disabled={!!pending || retakePending} onClick={() => void run("Requesting retake…", async () => {
        await api(base + "/retake", "POST");
        router.push("/trainee/dashboard");
      })}>{retakePending ? "Retake request pending" : "Request retake"}</Button>
      {retakes.length > 0 && <p className="mt-2 text-sm">Latest request: {retakes[0].status === "USED" ? "Approved" : retakes[0].status.toLowerCase()}</p>}
    </Card>}
  </div>;
}
