import type { CourseFinalAssessmentView } from "@bs23/contracts";

/** What a locked roadmap step says to the learner. */
export const unlockHint = (previousTitle?: string) =>
  previousTitle ? `Finish ${previousTitle} to unlock` : "Finish the previous module to unlock";

/** Where the learner takes a final assessment: the My Progress Check page. */
export const FINAL_ASSESSMENT_HREF = "/trainee/final-assessment";

/** How the "Final assessment" step of a course reads and whether it leads anywhere. */
export type FinalAssessmentStep = { locked: boolean; hint: string; href?: string };

/** The final assessment step for each state of the learner's final assessment. Without a state (an older answer) it stays locked. */
export function finalAssessmentStep(view: CourseFinalAssessmentView | undefined): FinalAssessmentStep {
  switch (view?.state) {
    case "PREPARING":
      return { locked: false, hint: "Your final assessment is being prepared" };
    case "READY":
      return { locked: false, hint: "Take your final assessment", href: FINAL_ASSESSMENT_HREF };
    case "IN_PROGRESS":
      return { locked: false, hint: "Continue your final assessment", href: FINAL_ASSESSMENT_HREF };
    case "SUBMITTED":
      return { locked: false, hint: "Submitted, waiting for the PM's review" };
    case "REPORTED":
      return { locked: false, hint: `Your score: ${view.score ?? 0}%` };
    default:
      return { locked: true, hint: "Finish all modules to unlock" };
  }
}
