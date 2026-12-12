"use client";

import type { AiAssessmentReport, FinalAssessmentEventView, FinalAssessmentRule, PmFinalAssessmentDetail } from "@bs23/contracts";
import { Badge, Card, ProgressBar, Table, Td } from "@/components/ui/ui";
import { formatDateTime } from "@/lib/utils";

export const TYPE_LABEL: Record<string, string> = { MCQ: "MCQ", THEORY: "Theory", PSEUDOCODE: "Pseudocode", HANDS_ON: "Hands on", CASE_STUDY: "Case study", FDE: "FDE perspective", DEEP_DOMAIN: "Deep domain" };
const SEVERITY_TONE = { HIGH: "red", MEDIUM: "amber", LOW: "gray" } as const;
const LIKELIHOOD_TONE = { HIGH: "red", MEDIUM: "amber", LOW: "green" } as const;
const RULE_TEXT: Record<FinalAssessmentRule, string> = {
  AWAY: "Left the page or the window",
  QUESTION_COPY: "Copied the question",
  ANSWER_PASTE: "Pasted into the answer",
};

/** What the user did while taking it: the same three rules as the Skill Assessment, with the time and the question. */
export function ProctoringCard({ detail }: { detail: PmFinalAssessmentDetail }) {
  const s = detail.eventSummary;
  const total = s.away + s.questionCopy + s.answerPaste;
  return (
    <Card title="What the user did while taking it" description="Recorded by the page: leaving the page, copying a question, pasting into an answer.">
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge tone={s.away > 0 ? "amber" : "green"}>Left the page: {s.away}</Badge>
        <Badge tone={s.questionCopy > 0 ? "amber" : "green"}>Copied a question: {s.questionCopy}</Badge>
        <Badge tone={s.answerPaste > 0 ? "red" : "green"}>Pasted an answer: {s.answerPaste}</Badge>
        {detail.submitReason === "TIME_UP" && <Badge tone="gray">The time was over: handed in automatically</Badge>}
      </div>
      {total === 0 ? (
        <p className="mt-3 text-sm text-muted">Nothing suspicious was recorded.</p>
      ) : (
        <Table head={["Time", "What happened", "Question"]} className="mt-3">
          {detail.events.map((e: FinalAssessmentEventView, i) => (
            <tr key={i}>
              <Td>{formatDateTime(e.occurredAt)}</Td>
              <Td>{RULE_TEXT[e.rule]}</Td>
              <Td>{e.questionId === null ? "—" : `Question ${e.questionId}`}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

/** The report the PM reads: result, every question with the answer, gaps, lesson plan, and the probable use of AI. */
export function AssessmentReport({ report, scoreOnly = false }: { report: AiAssessmentReport; scoreOnly?: boolean }) {
  return (
    <>
      <Card title="Result">
        <div className="flex flex-wrap items-center gap-3">
          {!scoreOnly && <Badge tone={report.verdict === "READY_FOR_INDUSTRY" ? "green" : "amber"}>{report.verdict === "READY_FOR_INDUSTRY" ? "Ready for Industry" : "Need improvement"}</Badge>}
          <span className="text-sm">Overall {report.score}%</span>
        </div>
        {/* A course final assessment is a score only: the PM decides what it means. */}
        <ProgressBar value={report.score} tone={scoreOnly || report.verdict === "READY_FOR_INDUSTRY" ? "green" : "amber"} label="Score" />
        {report.summary && <p className="mt-3 text-sm">{report.summary}</p>}
      </Card>

      <Card title="Questions and answers">
        <div className="space-y-4">
          {report.transcript.map((t) => (
            <div key={t.questionId} className="rounded-lg bg-slate-50 p-3 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {t.questionId}. {t.question} <Badge tone="blue">{TYPE_LABEL[t.type] ?? t.type}</Badge> <Badge tone={t.score >= 70 ? "green" : t.score >= 40 ? "amber" : "red"}>{t.score}%</Badge>
              </p>
              {t.options.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-muted">
                  {t.options.map((o, i) => (
                    <li key={i} className={i === t.correctOption ? "font-medium text-emerald-700" : undefined}>
                      {o}
                      {i === t.correctOption ? " (right answer)" : ""}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 whitespace-pre-wrap">
                <span className="text-muted">{t.options.length > 0 ? "Chosen: " : "Answer: "}</span>
                {t.answer || <span className="text-muted">No answer.</span>}
              </p>
              <p className="mt-1 text-muted">{t.comment}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card title="Gap analysis">
        {report.gaps.length === 0 ? (
          <p className="text-sm text-muted">No gap found.</p>
        ) : (
          <Table head={["Topic", "Gap", "Severity"]}>
            {report.gaps.map((g, i) => (
              <tr key={i}>
                <Td className="font-medium">{g.topic}</Td>
                <Td className="whitespace-normal">{g.gap}</Td>
                <Td>
                  <Badge tone={SEVERITY_TONE[g.severity]}>{g.severity.toLowerCase()}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Lesson plan to improve">
        {report.lessonPlan.length === 0 ? (
          <p className="text-sm text-muted">No lesson plan.</p>
        ) : (
          <ol className="space-y-3">
            {report.lessonPlan.map((s) => (
              <li key={s.step} className="rounded-lg bg-slate-50 p-3 text-sm">
                <p className="font-medium">
                  {s.step}. {s.focus} {s.duration && <span className="text-xs font-normal text-muted">· {s.duration}</span>}
                </p>
                <ul className="mt-1 list-disc pl-5 text-muted">
                  {s.activities.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </Card>

      <Card title="Probable use of AI" description={report.aiUse.disclaimer}>
        <p className="mb-3 text-sm">
          Likelihood: <Badge tone={LIKELIHOOD_TONE[report.aiUse.likelihood]}>{report.aiUse.likelihood.toLowerCase()}</Badge>
        </p>
        {report.aiUse.signals.length === 0 ? (
          <p className="text-sm text-muted">No signal found.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {report.aiUse.signals.map((s, i) => (
              <li key={i}>
                {s.signal} <span className="text-xs text-muted">({s.source === "measured" ? "measured by the page" : "read from the text by the AI"})</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-sm font-medium">How to protect the next assessment</p>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">
          {report.aiUse.protections.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      </Card>
    </>
  );
}
