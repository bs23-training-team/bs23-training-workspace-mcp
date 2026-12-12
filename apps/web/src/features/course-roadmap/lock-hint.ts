/** What a locked roadmap step says to the learner. */
export const unlockHint = (previousTitle?: string) =>
  previousTitle ? `Finish ${previousTitle} to unlock` : "Finish the previous module to unlock";

/** What the final assessment step says: locked until every module is complete; "Coming soon" once it is open. */
export const finalAssessmentHint = (allModulesComplete: boolean) =>
  allModulesComplete ? "Coming soon" : "Finish all modules to unlock";
