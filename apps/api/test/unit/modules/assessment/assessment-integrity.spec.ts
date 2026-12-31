import { HIGH_ANSWER_PASTE_AT, HIGH_AWAY_AT, deriveIntegrity, meetsIntegrity, noIntegrityCounts } from '../../../../src/modules/assessment/assessment-integrity.js';

const counts = (patch: Partial<ReturnType<typeof noIntegrityCounts>>) => ({ ...noIntegrityCounts(), ...patch });

describe('deriveIntegrity', () => {
  it('keeps the thresholds in named constants', () => {
    expect(HIGH_ANSWER_PASTE_AT).toBe(1);
    expect(HIGH_AWAY_AT).toBe(5);
  });
  it('CLEAR when there are no events', () => {
    expect(deriveIntegrity(counts({}))).toEqual({ level: 'CLEAR', counts: counts({}) });
  });
  it('REVIEW for a few AWAY events (just under the threshold)', () => {
    expect(deriveIntegrity(counts({ AWAY: 1 })).level).toBe('REVIEW');
    expect(deriveIntegrity(counts({ AWAY: HIGH_AWAY_AT - 1 })).level).toBe('REVIEW');
  });
  it('HIGH from five AWAY events', () => {
    expect(deriveIntegrity(counts({ AWAY: HIGH_AWAY_AT })).level).toBe('HIGH');
    expect(deriveIntegrity(counts({ AWAY: 40 })).level).toBe('HIGH');
  });
  it('REVIEW for copying the question text, however often', () => {
    expect(deriveIntegrity(counts({ QUESTION_COPY: 1 })).level).toBe('REVIEW');
    expect(deriveIntegrity(counts({ QUESTION_COPY: 50 })).level).toBe('REVIEW');
  });
  it('HIGH from a single paste into a written answer', () => {
    expect(deriveIntegrity(counts({ ANSWER_PASTE: HIGH_ANSWER_PASTE_AT })).level).toBe('HIGH');
    expect(deriveIntegrity(counts({ ANSWER_PASTE: 1, AWAY: 0 })).level).toBe('HIGH');
  });
  it('returns the counts it was given', () => {
    const given = counts({ AWAY: 3, ANSWER_PASTE: 1 });
    expect(deriveIntegrity(given).counts).toEqual(given);
  });
});

describe('meetsIntegrity', () => {
  it('REVIEW means REVIEW or higher, HIGH only HIGH', () => {
    expect(['CLEAR', 'REVIEW', 'HIGH'].map((level) => meetsIntegrity(level as never, 'REVIEW'))).toEqual([false, true, true]);
    expect(['CLEAR', 'REVIEW', 'HIGH'].map((level) => meetsIntegrity(level as never, 'HIGH'))).toEqual([false, false, true]);
  });
});
