/** What the trainee reads while the question set is not ready. The page asks again every 30 seconds in both cases. */
export function questionSetNotice(waitingForPm: boolean): string {
  return waitingForPm
    ? "Question preparation needs your PM. They have been told."
    : "Your questions are being prepared. This page checks again every 30 seconds.";
}
