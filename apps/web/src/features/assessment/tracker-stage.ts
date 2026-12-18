import type { AssessmentIntegrity, AssessmentStage, AssessmentTaskState, IntegrityLevel } from "@bs23/contracts";

export const TRACKER_STAGES: { id: AssessmentStage; label: string }[] = [
  { id: "NO_ASSESSMENT", label: "No assessment yet" },
  { id: "WAITING_FOR_PM_CONFIG", label: "Waiting for time and marks" },
  { id: "WAITING_FOR_QUESTIONS", label: "Waiting for questions" },
  { id: "READY_TO_START", label: "Ready to start" },
  { id: "IN_PROGRESS", label: "In progress" },
  { id: "SUBMITTED_WAITING_FOR_GRADING", label: "Handed in, waiting for grading" },
  { id: "GRADED_WAITING_FOR_SUGGESTIONS", label: "Graded, waiting for course suggestions" },
  { id: "COMPLETE", label: "Complete" },
];

export const stageLabel = (stage: AssessmentStage) => TRACKER_STAGES.find(item => item.id === stage)?.label ?? stage;

export function stageTone(stage: AssessmentStage): "gray" | "amber" | "blue" | "green" {
  if (stage === "COMPLETE") return "green";
  if (stage === "NO_ASSESSMENT") return "gray";
  if (stage === "WAITING_FOR_PM_CONFIG" || stage === "WAITING_FOR_QUESTIONS" || stage === "SUBMITTED_WAITING_FOR_GRADING" || stage === "GRADED_WAITING_FOR_SUGGESTIONS") return "amber";
  return "blue";
}

export function formatWhen(value: string | null) {
  return value ? new Date(value).toLocaleString() : "—";
}

export function formatScore(marks: number | null, total: number | null) {
  return marks === null || total === null ? "—" : `${marks} / ${total}`;
}

/** The small line under a stage that waits on an AI task: working on it, or stuck until a PM retries it. */
export function taskStateLabel(state: AssessmentTaskState | null): string | null {
  if (state === "PREPARING") return "Agent is preparing this";
  if (state === "WAITING_FOR_PM") return "Task failed: retry it on the AI tasks page";
  return null;
}

export const INTEGRITY_FILTERS: { id: Exclude<IntegrityLevel, "CLEAR">; label: string }[] = [
  { id: "REVIEW", label: "Needs review or higher" },
  { id: "HIGH", label: "High only" },
];

const INTEGRITY_BADGE: Record<IntegrityLevel, { label: string; tone: "green" | "amber" | "red" }> = {
  CLEAR: { label: "Clear", tone: "green" },
  REVIEW: { label: "Needs review", tone: "amber" },
  HIGH: { label: "High", tone: "red" },
};

export const integrityBadge = (level: IntegrityLevel) => INTEGRITY_BADGE[level];

/** "Away 3, Paste 1": only the events that happened; an empty text when there were none. */
export function integrityCountsText(integrity: AssessmentIntegrity): string {
  const { AWAY, QUESTION_COPY, ANSWER_PASTE } = integrity.counts;
  return [AWAY && `Away ${AWAY}`, QUESTION_COPY && `Question copy ${QUESTION_COPY}`, ANSWER_PASTE && `Paste ${ANSWER_PASTE}`].filter(Boolean).join(", ");
}

export const INTEGRITY_NOTE = "Signals from the browser, not proof. A trainee can use another device.";
