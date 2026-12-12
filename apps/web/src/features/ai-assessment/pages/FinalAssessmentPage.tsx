"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import {
  type AiAssessmentDepth,
  type AiAssessmentPeriod,
  type AiAssessmentQuestionsResponse,
  type AiAssessmentType,
  type ConfirmFinalGradesRequest,
  type PmFinalAssessmentDetail,
  type PmFinalAssessmentItem,
  type UserListItem,
} from "@bs23/contracts";
import { listUsers } from "@/features/directory/api";
import { Alert, Badge, Button, Card, ErrorState, Field, Input, Loading, PageHeader, Select, Table, Td, Textarea } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/utils";
import { assignAssessment, cancelAssessment, closeAssessment, confirmFinalGrades, getAssessment, getDraft, listAssessments, regradeAssessment, suggestQuestions } from "../api";
import { DRAFT_POLL_MS, assignBodyFromDraft, draftNotice, readDraftParam, withDraftParam } from "../draft-state";
import { ReviewGrades } from "../components/review-grades";
import { AssessmentReport, ProctoringCard, TYPE_LABEL } from "../components/assessment-report";
import { assessmentTitle } from "../period-label";
import { canWriteReportAgain, reportStateNotice, reportStateShort } from "../report-state";

const DEPTH: { value: AiAssessmentDepth; label: string }[] = [
  { value: "DEEP", label: "Deep" },
  { value: "INTERMEDIATE", label: "Intermediate" },
  { value: "SURFACE", label: "Surface" },
];
const TYPES: { value: AiAssessmentType; label: string }[] = [
  { value: "AUTO", label: "Bottom line (the AI picks from the topic)" },
  { value: "MCQ", label: "MCQ" },
  { value: "THEORY", label: "Theory" },
  { value: "PSEUDOCODE", label: "Pseudocode" },
  { value: "HANDS_ON", label: "Hands on" },
  { value: "CASE_STUDY", label: "Case study" },
  { value: "FDE", label: "FDE perspective" },
  { value: "DEEP_DOMAIN", label: "Deep domain" },
];
const STATUS: Record<string, { label: string; tone: "gray" | "blue" | "green" }> = {
  ASSIGNED: { label: "Waiting for the user", tone: "gray" },
  IN_PROGRESS: { label: "The user is taking it", tone: "blue" },
  SUBMITTED: { label: "Handed in", tone: "green" },
};

/**
 * Progress Check (PM). Pick a user and a period (weekly or monthly); the AI suggests questions on the sprint tasks and the
 * courses of that period (MCQ, theory, pseudocode); the PM removes the ones not wanted and gives the rest to the user. The user
 * takes it in their own login, with a timer and proctoring; when it is handed in the report comes back here.
 */
export function FinalAssessmentPage() {
  const toast = useToast();
  const [users, setUsers] = useState<UserListItem[]>([]);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [userId, setUserId] = useState("");
  const [period, setPeriod] = useState<AiAssessmentPeriod>("WEEKLY");
  const [depth, setDepth] = useState<AiAssessmentDepth>("INTERMEDIATE");
  // The API decides the number of questions from the work done, and the time from that; this value is not used.
  const durationMin = 30;
  const [types, setTypes] = useState<AiAssessmentType[]>(["AUTO"]);
  const [instruction, setInstruction] = useState("");

  const [busy, setBusy] = useState<"suggest" | "assign" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<(AiAssessmentQuestionsResponse & { userName?: string }) | null>(null);
  /** The draft a Claude agent is writing (kept in the address as ?draft= so a reload continues). */
  const [draftId, setDraftId] = useState<string | null>(null);
  const [draftTask, setDraftTask] = useState<"WRITING" | "WAITING_FOR_PM">("WRITING");
  /** The time the AI suggested; the PM can raise or lower it before giving the assessment. */
  const [minutes, setMinutes] = useState(30);

  const [items, setItems] = useState<PmFinalAssessmentItem[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PmFinalAssessmentDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  const loadList = useCallback(async () => {
    try {
      setItems(await listAssessments());
      setListError(null);
    } catch (e) {
      setListError(e instanceof Error ? e.message : "Could not load the assessments.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    void listUsers({ pageSize: 50 }).then((r) => {
      if (!active) return;
      if (r.ok && r.data) setUsers(r.data.items);
      else if (!r.ok) setUsersError(r.error);
    });
    listAssessments().then(
      (r) => active && setItems(r),
      (e) => active && setListError(e instanceof Error ? e.message : "Could not load the assessments."),
    );
    return () => {
      active = false;
    };
  }, []);

  const keepDraft = useCallback((next: string | null) => {
    setDraftId(next);
    setDraftTask("WRITING");
    window.history.replaceState(null, "", withDraftParam(window.location.pathname + window.location.search + window.location.hash, next));
  }, []);

  // A reload continues the draft in the address.
  useEffect(() => {
    void Promise.resolve().then(() => {
      const fromUrl = readDraftParam(window.location.search);
      if (fromUrl) setDraftId(fromUrl);
    });
  }, []);

  // While the agent writes the questions, ask every 15 seconds. READY shows the review page, as before.
  useEffect(() => {
    if (!draftId) return;
    let active = true;
    const check = () => {
      if (document.hidden) return;
      getDraft(draftId).then(
        (draft) => {
          if (!active) return;
          if (draft.status === "READY") {
            setSuggested(draft);
            setMinutes(draft.setup.durationMin);
            setDraftTask("WRITING");
          } else if (draft.status === "USED") {
            keepDraft(null);
          } else {
            setDraftTask(draft.taskState);
          }
        },
        (e) => {
          if (!active) return;
          setError(e instanceof Error ? e.message : "Could not read the draft.");
          keepDraft(null);
        },
      );
    };
    check();
    const timer = window.setInterval(check, DRAFT_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [draftId, keepDraft]);

  const openDetail = useCallback(async (id: string) => {
    setOpenId(id);
    setDetail(null);
    setDetailError(null);
    try {
      setDetail(await getAssessment(id));
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : "Could not load the assessment.");
    }
  }, []);

  const toggleType = (t: AiAssessmentType) =>
    setTypes((cur) => {
      if (t === "AUTO") return ["AUTO"];
      const without = cur.filter((x) => x !== "AUTO" && x !== t);
      const next = cur.includes(t) ? without : [...without, t];
      return next.length === 0 ? ["AUTO"] : next;
    });

  async function suggest() {
    setBusy("suggest");
    setError(null);
    try {
      const started = await suggestQuestions({ userId, period, depth, durationMin, types, ...(instruction.trim() ? { instruction: instruction.trim() } : {}) });
      keepDraft(started.draftId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not suggest questions.");
    } finally {
      setBusy(null);
    }
  }

  async function assign() {
    if (!suggested || !draftId) return;
    setBusy("assign");
    setError(null);
    try {
      const item = await assignAssessment(assignBodyFromDraft(draftId, suggested.questions, minutes));
      toast(`Given to ${item.userName}. They have a notice and can start when ready.`);
      setSuggested(null);
      keepDraft(null);
      setUserId("");
      await loadList();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not give it to the user.");
    } finally {
      setBusy(null);
    }
  }

  const removeQuestion = (id: number) =>
    setSuggested((s) => (s ? { ...s, questions: s.questions.filter((q) => q.id !== id).map((q, i) => ({ ...q, id: i + 1 })) } : s));

  async function regrade() {
    if (!openId) return;
    setDetailBusy(true);
    try {
      setDetail(await regradeAssessment(openId));
      await loadList();
    } catch (e) {
      toast(e instanceof Error ? e.message : "The AI could not write the report.", "error");
    } finally {
      setDetailBusy(false);
    }
  }

  async function confirmGrades(body: ConfirmFinalGradesRequest) {
    if (!openId) return;
    setDetailBusy(true);
    try {
      setDetail(await confirmFinalGrades(openId, body));
      toast("Grades confirmed. The trainee has a notice.");
      await loadList();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not confirm the grades.", "error");
    } finally {
      setDetailBusy(false);
    }
  }

  async function close() {
    if (!openId) return;
    setDetailBusy(true);
    try {
      setDetail(await closeAssessment(openId));
      await loadList();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not close it.", "error");
    } finally {
      setDetailBusy(false);
    }
  }

  async function cancel() {
    if (!openId) return;
    setDetailBusy(true);
    try {
      await cancelAssessment(openId);
      toast("Taken back.");
      setOpenId(null);
      setDetail(null);
      await loadList();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not take it back.", "error");
    } finally {
      setDetailBusy(false);
    }
  }

  return (
    <div className="space-y-6 print:space-y-4">
      <PageHeader
        title={
          openId ? (
            <span className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Back to the list"
                className="no-print rounded-lg p-1 hover:bg-slate-100"
                onClick={() => { setOpenId(null); setDetail(null); void loadList(); }}
              >
                <ChevronLeft className="h-8 w-8" aria-hidden="true" />
              </button>
              Progress Check
            </span>
          ) : (
            "Progress Check"
          )
        }
        description="Give a user a weekly or monthly assessment on their sprint work and courses. The user takes it with a timer and proctoring; the report comes back here."
        actions={detail?.report && <Button variant="secondary" className="no-print" onClick={() => window.print()}>Print / Save PDF</Button>}
      />
      {error && <Alert tone="red">{error}</Alert>}

      {!openId && !suggested && draftId && (
        <Alert tone={draftNotice({ taskState: draftTask }).tone}>
          {draftNotice({ taskState: draftTask }).text}{" "}
          {draftNotice({ taskState: draftTask }).link && <Link href="/pm/ai-tasks" className="font-medium underline">See AI tasks.</Link>}
          <span className="ml-2"><Button variant="secondary" size="sm" onClick={() => keepDraft(null)}>Stop waiting</Button></span>
        </Alert>
      )}

      {!openId && !suggested && !draftId && (
        <Card title="1. Who and what" description="The topics are taken from the user's sprint tasks and the courses they worked on in the period.">
          {usersError && <ErrorState message={usersError} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="User" htmlFor="fa-user" required>
              <Select id="fa-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
                <option value="">Choose a user…</option>
                {users.map((u) => (
                  <option key={u.userId} value={u.userId}>
                    {u.name} ({u.userId})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Period" htmlFor="fa-period" hint="Weekly: the last 7 days. Monthly: the last 30 days.">
              <Select id="fa-period" value={period} onChange={(e) => setPeriod(e.target.value as AiAssessmentPeriod)}>
                <option value="WEEKLY">Weekly</option>
                <option value="MONTHLY">Monthly</option>
              </Select>
            </Field>
            <Field label="Level of the assessment" htmlFor="fa-depth">
              <Select id="fa-depth" value={depth} onChange={(e) => setDepth(e.target.value as AiAssessmentDepth)}>
                {DEPTH.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <fieldset className="mt-4">
            <legend className="mb-2 text-sm font-medium">Question types</legend>
            <div className="flex flex-wrap gap-3">
              {TYPES.map((t) => (
                <label key={t.value} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={types.includes(t.value)} onChange={() => toggleType(t.value)} />
                  {t.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-4">
            <Field label="Your instruction for the AI (optional)" htmlFor="fa-instruction" hint="For example: focus on Git conflicts, keep the questions practical, or ask less about theory. The AI follows it when it writes the questions.">
              <Textarea id="fa-instruction" rows={3} maxLength={1000} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
            </Field>
          </div>
          <div className="mt-5">
            <Button onClick={suggest} loading={busy === "suggest"} disabled={!userId}>
              {busy === "suggest" ? "Asking the AI agent…" : "Suggest questions"}
            </Button>
          </div>
        </Card>
      )}

      {!openId && suggested && (
        <Card
          title={`2. Suggested questions for ${suggested.userName ?? suggested.setup.candidate.fullName}`}
          description={`${suggested.periodStart} to ${suggested.periodEnd} · from ${suggested.taskCount} sprint task(s) and ${suggested.courseCount} course(s). Remove any you do not want, then give it to the user.`}
        >
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-line p-3 text-sm">
            <label htmlFor="fa-minutes" className="font-medium">Time for the user (minutes)</label>
            <Input id="fa-minutes" type="number" min={5} max={240} className="w-24" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
            <span className="text-muted">The AI suggests {suggested.setup.durationMin} minutes for these questions. You can raise or lower it.</span>
          </div>
          <ol className="space-y-3">
            {suggested.questions.map((q) => (
              <li key={q.id} className="rounded-lg bg-slate-50 p-3 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {q.id}. <Badge tone="blue">{TYPE_LABEL[q.type] ?? q.type}</Badge> <Badge tone="gray">{q.topic}</Badge>
                  <Button size="sm" variant="secondary" onClick={() => removeQuestion(q.id)}>Remove</Button>
                </p>
                <p className="mt-2 whitespace-pre-wrap">{q.text}</p>
                {q.type === "MCQ" && (
                  <ul className="mt-1 list-disc pl-5 text-muted">
                    {q.options.map((o, i) => (
                      <li key={i} className={i === q.correctOption ? "font-medium text-emerald-700" : undefined}>
                        {o}
                        {i === q.correctOption ? " (right answer, only you see this)" : ""}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
          <div className="mt-4 flex gap-3">
            <Button onClick={assign} loading={busy === "assign"} disabled={suggested.questions.length === 0 || !Number.isInteger(minutes) || minutes < 5 || minutes > 240}>
              Give to {suggested.userName ?? suggested.setup.candidate.fullName} ({suggested.questions.length} questions)
            </Button>
            <Button variant="secondary" onClick={() => { setSuggested(null); keepDraft(null); }}>Back</Button>
          </div>
        </Card>
      )}

      {!openId && (
        <Card title="Assessments" action={<Button size="sm" variant="secondary" onClick={() => void loadList()}>Refresh</Button>}>
          {listError && <ErrorState message={listError} onRetry={() => void loadList()} />}
          {!items && !listError && <Loading label="Loading assessments…" />}
          {items && items.length === 0 && <p className="text-sm text-muted">Nothing given yet.</p>}
          {items && items.length > 0 && (
            <Table head={["User", "Period", "Status", "Result", "Proctoring", ""]}>
              {items.map((i) => {
                const flags = i.eventSummary.away + i.eventSummary.questionCopy + i.eventSummary.answerPaste;
                return (
                  <tr key={i.id}>
                    <Td className="font-medium">
                      {i.userName} <span className="text-xs font-normal text-muted">({i.userId})</span>
                    </Td>
                    <Td>
                      {assessmentTitle(i)}{i.period !== "COURSE" && <span className="text-xs text-muted"> {i.periodStart} to {i.periodEnd}</span>}
                    </Td>
                    <Td>
                      {i.timeOver ? <Badge tone="amber">Time is over, not handed in</Badge> : <Badge tone={STATUS[i.status]?.tone ?? "gray"}>{STATUS[i.status]?.label ?? i.status}</Badge>}
                    </Td>
                    <Td>
                      {i.reportState === "WAITING_FOR_REVIEW" ? (
                        <Badge tone="amber">Waiting for review</Badge>
                      ) : i.score !== null ? (
                        <>
                          {i.score}%{i.verdict !== null && (
                            <>
                              {" "}
                              <Badge tone={i.verdict === "READY_FOR_INDUSTRY" ? "green" : "amber"}>{i.verdict === "READY_FOR_INDUSTRY" ? "Ready for Industry" : "Need improvement"}</Badge>
                            </>
                          )}
                        </>
                      ) : i.status === "SUBMITTED" ? (
                        <span className="text-xs text-muted">{reportStateShort(i.reportState)}</span>
                      ) : (
                        "—"
                      )}
                    </Td>
                    <Td>{i.status === "ASSIGNED" ? "—" : flags === 0 ? <Badge tone="green">clean</Badge> : <Badge tone="amber">{flags} flag(s)</Badge>}</Td>
                    <Td>
                      <Button size="sm" variant="secondary" onClick={() => void openDetail(i.id)}>Open</Button>
                    </Td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Card>
      )}

      {openId && (
        <>
          {detailError && <ErrorState message={detailError} onRetry={() => void openDetail(openId)} />}
          {!detail && !detailError && <Loading label="Loading the assessment…" />}
          {detail && (
            <>
              <Card
                title={`${detail.userName} (${detail.userId}) · ${detail.period === "COURSE" ? assessmentTitle(detail) : `${assessmentTitle(detail)} assessment`}`}
                description={`${detail.period === "COURSE" ? "" : `${detail.periodStart} to ${detail.periodEnd} · `}${detail.questionCount} questions · ${detail.durationMin} minutes · given ${formatDateTime(detail.assignedAt)}`}
              >
                <dl className="mb-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  {[
                    ["Full name", detail.userName],
                    ["ID", detail.userId],
                    ["Total experience", detail.report?.candidate.totalExperience],
                    ["Assessment on", detail.report?.topics.join(", ")],
                    ["Date of assessment", detail.assessmentDate],
                  ]
                    .filter(([, v]) => v)
                    .map(([k, v]) => (
                      <div key={k} className="flex gap-2">
                        <dt className="w-40 shrink-0 text-muted">{k}</dt>
                        <dd className="font-medium">{v}</dd>
                      </div>
                    ))}
                </dl>
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <Badge tone={STATUS[detail.status]?.tone ?? "gray"}>{STATUS[detail.status]?.label ?? detail.status}</Badge>
                  {detail.startedAt && <span>Started {formatDateTime(detail.startedAt)}</span>}
                  {detail.submittedAt && <span>Handed in {formatDateTime(detail.submittedAt)}</span>}
                </div>
                {detail.status === "ASSIGNED" && (
                  <div className="mt-3">
                    <p className="mb-2 text-sm text-muted">The user has not started. You can take it back.</p>
                    <Button variant="secondary" loading={detailBusy} onClick={cancel}>Take it back</Button>
                  </div>
                )}
                {detail.status === "IN_PROGRESS" && !detail.timeOver && <p className="mt-3 text-sm text-muted">The user is taking it now. The report comes when it is handed in.</p>}
                {detail.status === "IN_PROGRESS" && detail.timeOver && (
                  <div className="mt-3">
                    <Alert tone="amber">The time is over and the user did not hand it in. Close it to grade the saved answers and write the report.</Alert>
                    <div className="mt-2">
                      <Button loading={detailBusy} onClick={close}>Close it and write the report</Button>
                    </div>
                  </div>
                )}
                {detail.status === "SUBMITTED" && !detail.report && (
                  <div className="mt-3">
                    <Alert tone={reportStateNotice(detail.reportState).tone}>
                      {reportStateNotice(detail.reportState).text}{" "}
                      {reportStateNotice(detail.reportState).link && <Link href="/pm/ai-tasks" className="font-medium underline">See AI tasks.</Link>}
                    </Alert>
                    {canWriteReportAgain(detail.reportState) && (
                      <div className="mt-2">
                        <Button loading={detailBusy} onClick={regrade}>Write the report again</Button>
                      </div>
                    )}
                  </div>
                )}
              </Card>
              {detail.status !== "ASSIGNED" && <ProctoringCard detail={detail} />}
              {detail.reviewable && detail.report && (
                <>
                  <Alert tone={reportStateNotice("WAITING_FOR_REVIEW").tone}>{reportStateNotice("WAITING_FOR_REVIEW").text}</Alert>
                  <ReviewGrades key={detail.id} report={detail.report} busy={detailBusy} onConfirm={(body) => void confirmGrades(body)} />
                </>
              )}
              {detail.confirmedAt && (
                <Alert tone="green">
                  Grades confirmed by {detail.confirmedByName ?? "a PM"} on {formatDateTime(detail.confirmedAt)}. The page is read-only now.
                </Alert>
              )}
              {detail.report && !detail.reviewable && <AssessmentReport report={detail.report} scoreOnly={detail.period === "COURSE"} />}
            </>
          )}
        </>
      )}
    </div>
  );
}
