import { describe, expect, it } from 'vitest';
import { newestFirst } from '../../../../src/modules/assessment/inbox-order.js';

const at = (iso: string) => new Date(iso);

describe('newestFirst', () => {
  it('puts the newest notice on top even when a retake request is older than an About you notice', () => {
    const retake = { id: 'retake', createdAt: at('2026-12-01T08:00:00Z') };
    const newIntake = { id: 'intake-new', createdAt: at('2026-12-03T20:15:56Z') };
    const oldIntake = { id: 'intake-old', createdAt: at('2026-11-30T09:00:00Z') };

    expect(newestFirst([retake, oldIntake, newIntake]).map((n) => n.id)).toEqual(['intake-new', 'retake', 'intake-old']);
  });

  it('does not change the list it was given', () => {
    const list = [{ createdAt: at('2026-12-01T00:00:00Z') }, { createdAt: at('2026-12-02T00:00:00Z') }];
    const copy = [...list];
    newestFirst(list);
    expect(list).toEqual(copy);
  });

  it('returns an empty list for no notices', () => {
    expect(newestFirst([])).toEqual([]);
  });
});
