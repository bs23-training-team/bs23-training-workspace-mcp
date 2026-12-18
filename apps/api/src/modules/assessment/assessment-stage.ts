import type { AssessmentStage, AssessmentTaskState } from '@bs23/contracts';

/** The fields of the latest ExpertiseVersion that decide the stage. */
export type StageInput = {
  status: 'IN_PROGRESS' | 'SUBMITTED' | 'PENDING_CONFIGURATION' | 'READY_TO_START';
  questionsGeneratedAt: Date | null;
  marksObtained: unknown;
  recommendationsGeneratedAt: Date | null;
};

/**
 * The one place that turns a version into a tracker stage. `null` means the trainee has no version yet.
 * READY_TO_START without questionsGeneratedAt is the stage in which the question task is open: the PM already set time and marks.
 */
export function deriveAssessmentStage(version: StageInput | null): AssessmentStage {
  if (!version) return 'NO_ASSESSMENT';
  switch (version.status) {
    case 'PENDING_CONFIGURATION':
      return 'WAITING_FOR_PM_CONFIG';
    case 'READY_TO_START':
      return version.questionsGeneratedAt ? 'READY_TO_START' : 'WAITING_FOR_QUESTIONS';
    case 'IN_PROGRESS':
      return 'IN_PROGRESS';
    case 'SUBMITTED':
      if (version.marksObtained === null || version.marksObtained === undefined) return 'SUBMITTED_WAITING_FOR_GRADING';
      return version.recommendationsGeneratedAt ? 'COMPLETE' : 'GRADED_WAITING_FOR_SUGGESTIONS';
  }
}

export type WaitingTaskKind = 'QUESTION_SET' | 'ASSESSMENT_GRADING' | 'COURSE_SUGGESTIONS';

/** The AI task a stage is waiting for, or null when the stage does not wait on one. */
export function waitingTaskKind(stage: AssessmentStage): WaitingTaskKind | null {
  switch (stage) {
    case 'WAITING_FOR_QUESTIONS':
      return 'QUESTION_SET';
    case 'SUBMITTED_WAITING_FOR_GRADING':
      return 'ASSESSMENT_GRADING';
    case 'GRADED_WAITING_FOR_SUGGESTIONS':
      return 'COURSE_SUGGESTIONS';
    default:
      return null;
  }
}

/**
 * The state of the task a stage waits for, from the statuses of that target's tasks of that kind, newest first.
 * Same rule as the result pages: an open task is PREPARING; when none is open and the latest FAILED or was cancelled a PM must retry it.
 */
export function taskStateFrom(statuses: readonly string[]): AssessmentTaskState {
  if (statuses.some((status) => status === 'QUEUED' || status === 'CLAIMED')) return 'PREPARING';
  return statuses[0] === 'FAILED' || statuses[0] === 'CANCELLED' ? 'WAITING_FOR_PM' : 'PREPARING';
}
