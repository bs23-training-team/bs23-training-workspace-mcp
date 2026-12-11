"use client";

// The learner screen of the quiz of a lesson.
//
// ## What this screen is, and what it is not
//
// The quiz belongs to ONE lesson. It is written by a Claude agent through the MCP task queue; while the lesson has no quiz
// yet the screen shows a notice and asks again every 30 seconds, it is stored in PostgreSQL, and it is graded by the API for real.
// The screen shows what the API answered and hands the answers back; it decides nothing about the
// attempt limit, the grade or the feedback.
//
// This is not the topic quiz. The topic quiz (see ./learner-quiz) belongs to a module, is served
// by E05's in-memory gateway, and is behind `NEXT_PUBLIC_E05_QUIZZES`. The lesson quiz is durable,
// so it is not behind a flag: the routes are served and the screen is offered.
//
// ## The feedback comes from the API
//
// After the answers are handed in, the API answers with the result of every question: what the
// learner chose, what the right answer was and why. The screen shows that answer as it is. It
// does not recompute anything, and it never learns the answer key before the attempt is handed in
// — the API does not send it.

import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleX, ListChecks } from "lucide-react";
import type { LessonQuizAttemptSubmitted, LessonQuizQuestionView } from "@bs23/contracts";

import { useLessonQuiz } from "../hooks";
import { startLessonQuizAttempt, submitLessonQuizAttempt } from "../lesson-quiz-api";
import { LESSON_QUIZ_POLL_MS, lessonQuizNotice } from "../lesson-quiz-notice";
import { Alert, Badge, Button, Card, EmptyState, Loading, ProgressBar } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";

/**
 * The questions of the quiz, with the answers the learner has picked.
 *
 * The answers are kept by question id, so a question that is answered twice keeps its last
 * answer.
 */
function QuizQuestions({
  questions,
  answers,
  onChoose,
}: {
  questions: LessonQuizQuestionView[];
  answers: Record<string, string>;
  onChoose: (questionId: string, optionId: string) => void;
}) {
  return (
    <ol className="space-y-5">
      {questions.map((question) => (
        <li key={question.id}>
          <p className="text-sm font-medium">
            {question.position}. {question.text}
          </p>
          <ul className="mt-2 space-y-1.5">
            {question.options.map((option) => (
              <li key={option.id}>
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name={question.id}
                    value={option.id}
                    checked={answers[question.id] === option.id}
                    onChange={() => onChoose(question.id, option.id)}
                    className="mt-1"
                  />
                  <span>
                    <span className="font-medium">{option.label}.</span> {option.text}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

/**
 * The result of an attempt, question by question.
 *
 * The API sends it after the submission, so the screen has nothing to grade itself.
 */
function QuizFeedback({ submitted }: { submitted: LessonQuizAttemptSubmitted }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={submitted.scorePct >= 50 ? "green" : "amber"}>
          {submitted.score}/{submitted.totalMarks} marks · {submitted.scorePct}%
        </Badge>
        {submitted.responses.filter((response) => response.isCorrect).length} of{" "}
        {submitted.responses.length} correct
      </div>

      <ol className="space-y-4">
        {submitted.responses.map((response) => (
          <li key={response.questionId} className="rounded-lg border border-line p-3">
            <p className="flex items-start gap-2 text-sm font-medium">
              {response.isCorrect ? (
                <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
              ) : (
                <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden />
              )}
              {response.position}. {response.questionText}
            </p>
            <dl className="mt-2 space-y-1 text-xs text-muted">
              <div className="flex gap-1">
                <dt>Your answer:</dt>
                <dd className="font-medium text-ink">
                  {response.selectedLabel
                    ? `${response.selectedLabel}. ${response.selectedText ?? ""}`
                    : "Not answered"}
                </dd>
              </div>
              {!response.isCorrect && (
                <div className="flex gap-1">
                  <dt>Correct answer:</dt>
                  <dd className="font-medium text-ink">
                    {response.correctLabel}. {response.correctText}
                  </dd>
                </div>
              )}
              {response.explanation && <div className="flex gap-1"><dt>Why:</dt><dd>{response.explanation}</dd></div>}
            </dl>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * The quiz of one lesson, on the page of that lesson.
 *
 * The screen reads the quiz, lets the learner start an attempt, take it and hand it in. The API
 * refuses a second attempt while one is still open, so the screen shows the open attempt instead
 * of a second "Start attempt" button.
 *
 * The very first attempt is started for the learner, so the questions are on the page as soon as
 * the lesson opens. After that the "Start attempt" button starts the next attempt.
 */
export function LearnerLessonQuiz({ lessonId }: { lessonId: string }) {
  const toast = useToast();
  const quiz = useLessonQuiz(lessonId);
  // The parts of the read that the effect below needs. `reload` keeps its identity between
  // renders, so it can be a dependency of the effect without restarting it.
  const { loading, error: readError, data, reload } = quiz;
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<LessonQuizAttemptSubmitted | null>(null);
  // The first attempt of a lesson is started for the learner, so the questions are on the page
  // when the lesson opens. This remembers that it was done, so the effect below does not start a
  // second attempt after the learner hands the first one in.
  const autoStarted = useRef(false);

  const choose = (questionId: string, optionId: string) => {
    setAnswers((last) => ({ ...last, [questionId]: optionId }));
  };

  const start = async () => {
    setBusy(true);
    setError("");
    const result = await startLessonQuizAttempt(lessonId);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    // The quiz is not written yet: the read below shows the notice.
    if (result.data && "state" in result.data) return quiz.reload();
    setFeedback(null);
    setAnswers({});
    toast("Attempt started.");
    quiz.reload();
  };

  const send = async (attemptId: string) => {
    setBusy(true);
    setError("");
    const result = await submitLessonQuizAttempt(
      attemptId,
      quiz.data?.quiz?.questions.map((question) => ({
        questionId: question.id,
        selectedOptionId: answers[question.id] ?? null,
      })) ?? [],
    );
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setFeedback(result.data!);
    setAnswers({});
    toast("Answers handed in.");
    quiz.reload();
  };

  // The first attempt is started for the learner, so the questions are on the page when the
  // lesson opens: a learner who opens a lesson sees the quiz, not an empty card and a button.
  //
  // Only the very first attempt is started this way. Once the learner has taken the quiz, the
  // "Start attempt" button is what starts the next one, so the button is not dead.
  //
  // The API refuses a second attempt while one is open, so the attempt is only started when the
  // read shows no open one. A refusal is not an error the learner has to read: the read is
  // repeated, and the open attempt it finds is the one the learner answers.
  // While the quiz is being written, the page asks again every 30 seconds.
  const waiting = !loading && !readError && data && data.state !== "READY";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(reload, LESSON_QUIZ_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, reload]);

  useEffect(() => {
    if (loading || readError || !data) return;
    if (!data.quiz) return;
    if (autoStarted.current) return;
    if (data.attempts.length > 0) {
      // The learner has taken this quiz before: the button starts the next attempt.
      autoStarted.current = true;
      return;
    }
    autoStarted.current = true;

    void startLessonQuizAttempt(lessonId).then(() => {
      // Either the attempt was created or one was already open: the read brings in the truth.
      reload();
    });
  }, [loading, readError, data, lessonId, reload]);

  // A reload keeps the last answer on screen, so the 30-second check does not flash the loading text.
  if (quiz.loading && !quiz.data) return <Loading label="Loading the quiz…" />;
  if (quiz.error) return <Alert tone="red">{quiz.error}</Alert>;
  if (!quiz.data) return null;

  const lessonQuiz = quiz.data.quiz;
  const attempts = quiz.data.attempts;
  const openAttempt = attempts.find((attempt) => attempt.status === "IN_PROGRESS");
  const lastSubmitted = feedback ?? attempts.find((attempt) => attempt.status === "SUBMITTED");

  if (!lessonQuiz) {
    const state = quiz.data.state === "WAITING_FOR_PM" ? "WAITING_FOR_PM" : "PREPARING";
    return (
      <EmptyState
        title={state === "WAITING_FOR_PM" ? "The quiz needs your PM" : "Quiz being prepared"}
        description={lessonQuizNotice(state)}
      />
    );
  }

  return (
    <div className="space-y-5">
      {error && <Alert tone="red">{error}</Alert>}

      <Card
        title="Quiz of this lesson"
        description={`${lessonQuiz.totalQuestions} questions · ${lessonQuiz.theoreticalCount} theoretical, ${lessonQuiz.analyticalCount} analytical`}
        action={
          attempts.length > 0 ? (
            <Badge tone="blue">{attempts.length} attempts</Badge>
          ) : undefined
        }
      >
        <p className="text-xs text-muted">
          The quiz covers this lesson only. Every attempt is graded, and you may take it again.
        </p>
      </Card>

      {openAttempt && (
        <Card
          title={`Attempt ${openAttempt.attemptNo}`}
          description="Pick one answer per question, then hand in."
        >
          <QuizQuestions questions={lessonQuiz.questions} answers={answers} onChoose={choose} />
          <div className="mt-5 flex justify-end">
            <Button loading={busy} onClick={() => void send(openAttempt.id)}>
              Hand in answers
            </Button>
          </div>
        </Card>
      )}

      {!openAttempt && (
        <div className="flex justify-end">
          <Button loading={busy} onClick={() => void start()}>
            Start attempt
          </Button>
        </div>
      )}

      {feedback && (
        <Card title="Your result">
          <QuizFeedback submitted={feedback} />
        </Card>
      )}

      {!feedback && attempts.length > 0 && (
        <Card title="Your attempts">
          <ul className="divide-y divide-line">
            {attempts.map((attempt) => (
              <li key={attempt.id} className="flex items-center justify-between py-2 text-sm">
                <span className="flex items-center gap-2">
                  {attempt.status === "SUBMITTED" ? (
                    <CircleCheck className="h-4 w-4 text-emerald-600" aria-hidden />
                  ) : (
                    <ListChecks className="h-4 w-4 text-muted" aria-hidden />
                  )}
                  Attempt {attempt.attemptNo}
                </span>
                <span className="flex items-center gap-2 text-xs text-muted">
                  {attempt.status}
                  {attempt.score != null && (
                    <Badge tone="green">
                      {attempt.score}/{attempt.totalMarks}
                    </Badge>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {lastSubmitted && lastSubmitted.status === "SUBMITTED" && lastSubmitted.score != null && (
        <Card title="Your best attempt">
          <ProgressBar
            value={Math.round((lastSubmitted.score / Math.max(1, lastSubmitted.totalMarks)) * 100)}
            tone={lastSubmitted.score / Math.max(1, lastSubmitted.totalMarks) >= 0.5 ? "green" : "amber"}
            label="Score of the last submitted attempt"
          />
        </Card>
      )}
    </div>
  );
}
