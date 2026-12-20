import type { CourseDeleteImpact } from "@bs23/contracts";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The numbers of the delete dialog in words: "4 trainees are assigned, 2 have started, 1 final assessment attempt". */
export function impactSentence(impact: CourseDeleteImpact): string {
  const { assignees, traineesStarted, finalAssessmentAttempts } = impact;
  if (assignees === 0 && traineesStarted === 0 && finalAssessmentAttempts === 0) {
    return "No trainee is assigned to this course and nobody has started it.";
  }
  const assigned = `${plural(assignees, "trainee is", "trainees are")} assigned`;
  const started = traineesStarted === 0 ? "none have started" : `${traineesStarted} ${traineesStarted === 1 ? "has" : "have"} started`;
  const attempts = plural(finalAssessmentAttempts, "final assessment attempt", "final assessment attempts");
  return `${assigned}, ${started}, ${attempts}.`;
}

/** The red Delete button is on only when the PM has typed the course title exactly. */
export function canDeleteCourse(title: string, typed: string): boolean {
  return title.length > 0 && typed === title;
}
