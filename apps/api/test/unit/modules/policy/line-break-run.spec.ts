import { describe, expect, it } from 'vitest';
import { LINE_BREAK_RUN } from '../../../../src/modules/policy/policy-content.js';

// The pattern that was in policy-content.ts before it was rewritten to avoid repeated backtracking.
const OLD = /\s*\n\s*/g;

const SAMPLES = [
  '', 'a', 'a b', 'a\nb', 'a \n b', 'a\n\nb', 'a \t\n \t b', '\n', ' \n ', '  ', '\n\n\n', 'a\r\nb', 'a \nb', 'a\n b',
  'x  \n  \n  y', ' a', 'a ', 'a\n', '\na', 'a b\nc d\n\ne',
];

function fuzz(count: number): string[] {
  let seed = 987654;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
  const alphabet = ['a', 'b', ' ', '\n', '\t', '\r', ' ', ' ', '.'];
  return Array.from({ length: count }, () => {
    const length = next() % 14;
    return Array.from({ length }, () => alphabet[next() % alphabet.length]).join('');
  });
}

describe('LINE_BREAK_RUN gives the same result as the old pattern', () => {
  it('agrees on fixed samples', () => {
    for (const sample of SAMPLES) expect(sample.replace(LINE_BREAK_RUN, ' '), JSON.stringify(sample)).toBe(sample.replace(OLD, ' '));
  });

  it('agrees on 20000 generated strings', () => {
    for (const sample of fuzz(20_000)) expect(sample.replace(LINE_BREAK_RUN, ' '), JSON.stringify(sample)).toBe(sample.replace(OLD, ' '));
  });

  it('agrees on long runs of white space, with and without a line break', () => {
    for (const sample of [' '.repeat(2000), ' '.repeat(2000) + 'x', ' '.repeat(2000) + '\n' + ' '.repeat(2000), 'a' + ' '.repeat(1000) + '\n']) {
      expect(sample.replace(LINE_BREAK_RUN, ' ')).toBe(sample.replace(OLD, ' '));
    }
  });

  it('answers a very long run of spaces quickly', () => {
    const started = Date.now();
    ' '.repeat(200_000).replace(LINE_BREAK_RUN, ' ');
    expect(Date.now() - started).toBeLessThan(500);
  });
});
