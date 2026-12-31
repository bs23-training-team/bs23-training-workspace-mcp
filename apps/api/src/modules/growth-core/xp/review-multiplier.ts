/**
 * The PM review multiplier: when a PM awards XP that was waiting for review (PENDING or HELD), the amount awarded is the base
 * amount times the multiplier, rounded half up to a whole number, and at least 1. Whole hundredths are used because the rule has
 * at most two decimals, so 5 x 1.5 is exactly 8 (7.5 rounds up) and no floating point error can turn 2.675 into 2.67.
 * XP that is awarded at once is never passed here. A base amount of 0 or less is left as it is.
 */
export function multipliedAmount(base: number, multiplier: number): number {
  if (base <= 0) return base;
  const hundredths = Math.round(multiplier * 100);
  return Math.max(1, Math.floor((base * hundredths + 50) / 100));
}

/** The words saved with the decision so the record shows the base amount, the multiplier and the result. */
export function describeMultiplied(base: number, multiplier: number, result: number): string {
  return `base ${base} XP × ${multiplier} = ${result} XP`;
}
