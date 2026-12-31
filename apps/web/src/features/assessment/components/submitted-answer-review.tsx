"use client";

import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/ui";
import { cn } from "@/lib/utils";
import { api, assessmentError, intakePath } from "../api";
import { QuestionText } from "./question-text";

type ReviewedQuestion = {
  questionId: string;
  position: number;
  question: string;
  submittedAnswer: string | null;
  skipped: boolean;
  marks: number;
  marksAwarded: number | null;
  outcome: "correct" | "incorrect" | "partial" | "pending" | "skipped";
  correctAnswer: string | null;
  expectedPoints: string[];
};

export function SubmittedAnswerReview({ id, manager = false, graded = false, title = "Questions and your answers" }: {
  id: string;
  manager?: boolean;
  graded?: boolean;
  title?: string;
}) {
  const [questions, setQuestions] = useState<ReviewedQuestion[]>();
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void api<{ questions: ReviewedQuestion[] }>(intakePath(id) + "/submitted-answers")
      .then((result) => {
        if (!active) return;
        setQuestions(result.questions);
        setError("");
      })
      .catch((cause: unknown) => { if (active) setError(assessmentError(cause)); });
    return () => { active = false; };
  }, [id, graded]);

  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
    <h2 className="text-xl font-semibold">{title}</h2>
    {error && <Alert tone="red">{error}</Alert>}
    {!questions && !error && <p className="text-sm text-muted">Loading submitted answers…</p>}
    {questions?.length === 0 && <p className="text-sm text-muted">No saved questions are available for this attempt.</p>}
    {questions?.map((question) => <article key={question.questionId} className={cn(
      "rounded-lg border p-4",
      question.outcome === "incorrect" ? "border-red-100 bg-red-50/50" : "border-slate-200",
    )}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-semibold">Question {question.position}</h3>
        <p className="text-sm">{question.marksAwarded === null ? `Not graded · ${question.marks} marks` : `${question.marksAwarded} / ${question.marks} marks`}</p>
      </div>
      <QuestionText text={question.question} className="mt-2" />
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm font-semibold">
        <span>{manager ? "Submitted answer" : "Your answer"}</span>
        {question.outcome === "correct" && <span className="inline-flex items-center gap-1 text-green-700"><Check size={16} aria-hidden /> Correct</span>}
        {question.outcome === "incorrect" && <span className="inline-flex items-center gap-1 text-red-700"><X size={16} aria-hidden /> Incorrect</span>}
        {question.outcome === "partial" && <span className="text-amber-800">Partially correct</span>}
      </div>
      <p className="whitespace-pre-wrap">{question.skipped ? "Skipped" : question.submittedAnswer ?? "Answer unavailable"}</p>
      {question.correctAnswer && question.outcome !== "correct" &&
        <p className="mt-2 text-sm text-green-800"><strong>Correct answer</strong> · {question.correctAnswer}</p>}
      {question.outcome !== "correct" && !!question.expectedPoints?.length && <div className="mt-2 text-sm">
        <p className="font-semibold">Expected answer points</p>
        <ul className="list-disc pl-5">{question.expectedPoints.map((point) => <li key={point}>{point}</li>)}</ul>
      </div>}
    </article>)}
  </section>;
}
