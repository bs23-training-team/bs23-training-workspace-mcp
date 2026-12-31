import { ASSESSMENT_MINUTES_MAX, ASSESSMENT_MINUTES_MESSAGE, ASSESSMENT_MINUTES_MIN, isAssessmentMinutes } from "@bs23/contracts";

export { ASSESSMENT_MINUTES_MAX, ASSESSMENT_MINUTES_MIN };

export function assessmentMinutesError(text: string): string {
  const trimmed = text.trim();
  return trimmed !== "" && /^\d+$/.test(trimmed) && isAssessmentMinutes(Number(trimmed)) ? "" : ASSESSMENT_MINUTES_MESSAGE;
}
