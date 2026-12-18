import type { AssessmentStage } from "@bs23/contracts";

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
