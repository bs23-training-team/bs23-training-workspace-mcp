/**
 * True when a trainee's XP of the last full week fell by `alertPct` percent or more compared with the week before.
 * Needs XP in the week before (a week before of 0 XP has nothing to fall from) and a real fall (equal or more XP is no drop,
 * even when the alert is set to 0). Whole numbers only, so a drop of exactly 30% counts at a setting of 30.
 */
export function droppedBy(before: number, last: number, alertPct: number): boolean {
  if (before <= 0 || last >= before) return false;
  return (before - last) * 100 >= alertPct * before;
}

/** How far XP fell, in whole percent, for the message. */
export function dropPercent(before: number, last: number): number {
  return before <= 0 ? 0 : Math.round(((before - last) * 100) / before);
}
