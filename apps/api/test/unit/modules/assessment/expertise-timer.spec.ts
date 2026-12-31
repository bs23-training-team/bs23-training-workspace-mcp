import { describe, expect, it, vi } from 'vitest';
import { expertiseDeadline, timing } from '../../../../src/modules/assessment/expertise-timer.service.js';

describe('expertiseDeadline with long durations', () => {
  const startedAt = new Date('2026-12-21T09:00:00.000Z');

  it.each([1, 181, 240, 600, 2147483647])('gives a valid ISO date for %i minutes', (minutes) => {
    const deadline = expertiseDeadline(startedAt, minutes);
    expect(deadline).toBe(startedAt.getTime() + minutes * 60_000);
    expect(Number.isNaN(new Date(deadline).getTime())).toBe(false);
    expect(new Date(deadline).toISOString()).toMatch(/^\d{4,}-\d{2}-\d{2}T/);
  });

  it('computing timing for a long duration does not start any timer', () => {
    vi.useFakeTimers();
    try {
      const spy = vi.spyOn(globalThis, 'setTimeout');
      const out = timing({ id: 'a', status: 'IN_PROGRESS', startedAt: new Date(), durationMin: 2147483647 });
      expect(out.remainingMs).toBeGreaterThan(2 ** 31);
      expect(spy).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('resumes after a refresh from the stored start and reports expiry as zero', () => {
    const now = Date.now();
    const resumed = timing({ id: 'a', status: 'IN_PROGRESS', startedAt: new Date(now - 100 * 60_000), durationMin: 600 });
    expect(resumed.remainingMs).toBeGreaterThan(499 * 60_000);
    expect(resumed.remainingMs).toBeLessThanOrEqual(500 * 60_000);
    const expired = timing({ id: 'a', status: 'IN_PROGRESS', startedAt: new Date(now - 700 * 60_000), durationMin: 600 });
    expect(expired.remainingMs).toBe(0);
  });
});
