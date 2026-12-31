"use client";

import Link from "next/link";
import { Badge, Card } from "@/components/ui/ui";
import { listAssessments } from "@/features/ai-assessment/api";
import { reportStateShort } from "@/features/ai-assessment/report-state";
import { fetchPmFinalAssessment } from "../api";
import { finalAssessmentStateText } from "../final-assessment-state";
import { useAsyncData } from "../useAsyncData";

/**
 * For the PM, on the course page: who has the final assessment of this course, how far they are, and the score once it is graded.
 * A score only: no pass or fail; the PM opens the Progress Check page to read the report and decides.
 */
export function CourseFinalAssessments({ courseId }: { courseId: string }) {
  const { data, error } = useAsyncData(() => listAssessments(courseId), "Could not load the final assessments.", courseId);
  const { data: state } = useAsyncData(() => fetchPmFinalAssessment(courseId), "Could not load the final assessment state.", courseId);
  const status = state ? finalAssessmentStateText(state) : null;
  const rows = data ?? [];

  return (
    <section className="mt-8">
      <Card
        title="Final assessment"
        description="Every learner who completes all lessons gets it automatically. The score is shown here; the Progress Check page has the report."
      >
        {status && (
          <p className="mb-3 flex items-center gap-2 text-sm">
            <Badge tone={status.tone}>{status.text}</Badge>
            {state && state.state !== "READY" && <span className="text-xs text-amber-800">Assign stays disabled until it is written.</span>}
            {status.href && (
              <Link href={status.href} className="text-xs text-brand-600 hover:underline">
                AI tasks
              </Link>
            )}
          </p>
        )}
        {error && <p className="text-sm text-red-700">{error}</p>}
        {!error && data && rows.length === 0 && <p className="text-sm text-muted">Nobody has finished this course yet.</p>}
        {rows.length > 0 && (
          <ul className="divide-y divide-line text-sm">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-medium">{row.userName}</span>
                <span className="flex items-center gap-3">
                  {row.score !== null ? (
                    <Badge tone="blue">Score {row.score}%</Badge>
                  ) : (
                    <span className="text-xs text-muted">{row.status === "SUBMITTED" ? reportStateShort(row.reportState) : row.status === "IN_PROGRESS" ? "In progress" : "Not started"}</span>
                  )}
                  <Link href="/pm/final-assessment" className="text-xs text-brand-600 hover:underline">
                    Open
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}
