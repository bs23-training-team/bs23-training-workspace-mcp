"use client";

import { useState } from "react";
import type { AiAssessmentReport } from "@bs23/contracts";
import { Alert, Badge, Button, Card, Input, Textarea } from "@/components/ui/ui";
import { COMMENT_MAX, MAX_MARK, confirmBody, initialMarks, markError, previewScore, type MarkDraft } from "../review-marks";
import { TYPE_LABEL } from "./assessment-report";

/**
 * The PM's review of a course final: the multiple choice marks are read-only, every theory and code question shows the agent's mark and
 * comment and both can be changed. "Confirm grades" sends the marks; the server checks them and works out every result and the score.
 */
export function ReviewGrades({ report, busy, onConfirm }: { report: AiAssessmentReport; busy: boolean; onConfirm: (body: NonNullable<ReturnType<typeof confirmBody>>) => void }) {
  const [marks, setMarks] = useState<Record<number, MarkDraft>>(() => initialMarks(report));
  const body = confirmBody(marks);
  const set = (id: number, patch: Partial<MarkDraft>) => setMarks((m) => ({ ...m, [id]: { ...m[id]!, ...patch } }));

  return (
    <Card title="Review the grades" description="The server marked the multiple choice questions. The AI agent drafted the other marks and comments: change any of them, then confirm. The trainee sees nothing until you confirm.">
      <p className="mb-4 text-sm">
        Score with these marks: <span className="font-medium">{previewScore(report, marks)}%</span> <span className="text-muted">(the server works out the final score when you confirm)</span>
      </p>
      <div className="space-y-4">
        {report.transcript.map((t) => {
          const mark = marks[t.questionId];
          const error = mark ? markError(mark) : null;
          return (
            <div key={t.questionId} className="rounded-lg bg-slate-50 p-3 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {t.questionId}. {t.question} <Badge tone="blue">{TYPE_LABEL[t.type] ?? t.type}</Badge>
              </p>
              <p className="mt-2 whitespace-pre-wrap">
                <span className="text-muted">{t.options.length > 0 ? "Chosen: " : "Answer: "}</span>
                {t.answer || <span className="text-muted">No answer.</span>}
              </p>
              {mark ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-[8rem_1fr]">
                  <label className="text-xs text-muted">
                    Mark (0 to {MAX_MARK})
                    <Input type="number" inputMode="numeric" min={0} max={MAX_MARK} step={1} aria-label={`Mark for question ${t.questionId}`} value={mark.score} onChange={(e) => set(t.questionId, { score: e.target.value })} />
                  </label>
                  <label className="text-xs text-muted">
                    Comment
                    <Textarea rows={3} maxLength={COMMENT_MAX} aria-label={`Comment for question ${t.questionId}`} value={mark.comment} onChange={(e) => set(t.questionId, { comment: e.target.value })} />
                  </label>
                  {error && <p className="text-xs text-red-700 sm:col-span-2">{error}</p>}
                </div>
              ) : (
                <p className="mt-2 text-muted">
                  Marked by the server: <Badge tone={t.score === 100 ? "green" : "red"}>{t.score}%</Badge> {t.comment}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {body === null && <Alert tone="amber">Fix the marks above before you confirm.</Alert>}
      <div className="mt-4">
        <Button loading={busy} disabled={body === null} onClick={() => body && onConfirm(body)}>Confirm grades</Button>
      </div>
    </Card>
  );
}
