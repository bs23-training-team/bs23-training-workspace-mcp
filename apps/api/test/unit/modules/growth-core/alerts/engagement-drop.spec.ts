import { dropPercent, droppedBy } from '../../../../../src/modules/growth-core/alerts/engagement-drop.js';

describe('droppedBy', () => {
  it('is true at exactly the alert percentage and above it', () => {
    expect(droppedBy(100, 70, 30)).toBe(true); // 30% less
    expect(droppedBy(100, 50, 30)).toBe(true);
    expect(droppedBy(100, 0, 30)).toBe(true);
  });

  it('is false for a smaller drop', () => {
    expect(droppedBy(100, 71, 30)).toBe(false); // 29% less
    expect(droppedBy(100, 90, 30)).toBe(false);
  });

  it('is false when the week before had no XP: there is nothing to fall from', () => {
    expect(droppedBy(0, 0, 30)).toBe(false);
    expect(droppedBy(0, 10, 30)).toBe(false);
  });

  it('is false when XP stayed the same or grew, even with the alert set to 0', () => {
    expect(droppedBy(100, 100, 0)).toBe(false);
    expect(droppedBy(100, 150, 0)).toBe(false);
    expect(droppedBy(100, 99, 0)).toBe(true); // any fall at a setting of 0
  });

  it('uses whole numbers, so 25 of 35 XP (28.6% less) is below 30 and 24 of 35 (31.4% less) is above', () => {
    expect(droppedBy(35, 25, 30)).toBe(false);
    expect(droppedBy(35, 24, 30)).toBe(true);
  });
});

describe('dropPercent', () => {
  it('rounds to a whole percent', () => {
    expect(dropPercent(100, 70)).toBe(30);
    expect(dropPercent(35, 24)).toBe(31);
    expect(dropPercent(0, 0)).toBe(0);
  });
});
