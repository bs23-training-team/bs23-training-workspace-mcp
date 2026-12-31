import { describeMultiplied, multipliedAmount } from '../../../../../src/modules/growth-core/xp/review-multiplier.js';

describe('multipliedAmount', () => {
  it('gives 8 for a kudos of 5 with a multiplier of 1.5 (7.5 rounds half up)', () => {
    expect(multipliedAmount(5, 1.5)).toBe(8);
  });

  it('leaves the amount alone when the multiplier is 1', () => {
    for (const base of [1, 5, 10, 25, 40]) expect(multipliedAmount(base, 1)).toBe(base);
  });

  it('rounds half up and below half down', () => {
    expect(multipliedAmount(10, 0.25)).toBe(3); // 2.5 -> 3
    expect(multipliedAmount(10, 0.24)).toBe(2); // 2.4 -> 2
    expect(multipliedAmount(3, 1.5)).toBe(5); // 4.5 -> 5
    expect(multipliedAmount(7, 1.1)).toBe(8); // 7.7 -> 8
  });

  it('is exact for two-decimal multipliers that floating point gets wrong', () => {
    expect(multipliedAmount(1, 2.675)).toBe(3); // not a possible rule value, still no drift
    expect(multipliedAmount(100, 1.15)).toBe(115); // 114.99999999999999 in floating point
    expect(multipliedAmount(200, 0.29)).toBe(58);
  });

  it('never gives less than 1 for a positive amount', () => {
    expect(multipliedAmount(5, 0)).toBe(1);
    expect(multipliedAmount(1, 0.1)).toBe(1);
  });

  it('multiplies up to the largest rule value', () => {
    expect(multipliedAmount(5, 99.99)).toBe(500); // 499.95 -> 500
  });

  it('leaves an amount of 0 or less alone', () => {
    expect(multipliedAmount(0, 3)).toBe(0);
    expect(multipliedAmount(-10, 1.5)).toBe(-10);
  });
});

describe('describeMultiplied', () => {
  it('shows the base, the multiplier and the result', () => {
    expect(describeMultiplied(5, 1.5, 8)).toBe('base 5 XP × 1.5 = 8 XP');
  });
});
