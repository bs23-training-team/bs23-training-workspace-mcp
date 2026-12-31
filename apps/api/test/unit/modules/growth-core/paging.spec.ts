import { describe, expect, it } from 'vitest';
import { DEFAULT_PAGE, MAX_PAGE, pageSize, paginate, parseLimit } from '../../../../src/modules/growth-core/paging.js';

describe('paging (FR-GRW-53)', () => {
  it('a page is 20 rows when no limit is sent, and never more than 100', () => {
    expect([DEFAULT_PAGE, MAX_PAGE]).toEqual([20, 100]);
    expect([pageSize(), pageSize(5), pageSize(100), pageSize(101)]).toEqual([20, 5, 100, 100]);
  });

  it('reads a limit that is a whole number of 1 or more, and refuses anything else', () => {
    expect([parseLimit(undefined), parseLimit('1'), parseLimit('250')]).toEqual([undefined, 1, 250]);
    for (const wrong of ['', '0', '-1', '1.5', 'ten', '05']) {
      expect(() => parseLimit(wrong)).toThrowError(expect.objectContaining({ code: 'VALIDATION' }) as Error);
    }
  });

  it('keeps the default of paginate(), which other modules use, at the maximum', () => {
    const rows = Array.from({ length: 30 }, (_, i) => i);
    expect(paginate(rows, null).rows).toHaveLength(30);
  });
});
