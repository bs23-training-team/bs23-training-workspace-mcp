import { describe, expect, it } from 'vitest';
import { EMAIL } from '../../../../src/modules/directory/user-edit.service.js';

// The pattern that was in the directory and the reports module before it was rewritten to avoid repeated backtracking.
const OLD = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SAMPLES = [
  'a@b.c', 'jane.doe@company.com', 'a@b', 'a@b.', 'a@.b', 'a@.', 'a@..', 'a@...', 'a@b..c', 'a@.b.c', 'a@b.c.',
  '@b.c', 'a@@b.c', 'a b@c.d', 'a@b .c', 'a@b.c d', ' a@b.c', 'a@b.c ', 'a@b.c\n', '\na@b.c', '', '@', '.', 'a', 'a@b.c@d.e',
  'a@b-c.d', 'a+tag@sub.domain.example', 'ü@b.ç', 'a@b.c ', 'a\t@b.c', 'a@b .c',
];

function fuzz(count: number): string[] {
  // A small fixed generator, so a failure can be reproduced.
  let seed = 12345;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
  const alphabet = ['a', 'b', '.', '@', ' ', '\n', '\t', '-', ' ', 'é'];
  return Array.from({ length: count }, () => {
    const length = next() % 12;
    return Array.from({ length }, () => alphabet[next() % alphabet.length]).join('');
  });
}

describe('the directory EMAIL pattern matches exactly what the old pattern matched', () => {
  const pattern = EMAIL;

  it('agrees on fixed samples', () => {
    for (const sample of SAMPLES) expect(pattern.test(sample), JSON.stringify(sample)).toBe(OLD.test(sample));
  });

  it('agrees on 20000 generated strings', () => {
    for (const sample of fuzz(20_000)) expect(pattern.test(sample), JSON.stringify(sample)).toBe(OLD.test(sample));
  });

  it('agrees on long strings built to make the old pattern retry', () => {
    for (const sample of ['a@' + 'a'.repeat(2000), 'a@' + 'a'.repeat(2000) + '.', 'a@' + '.'.repeat(2000), 'a@' + 'a.'.repeat(1000) + ' ']) {
      expect(pattern.test(sample)).toBe(OLD.test(sample));
    }
  });

  it('answers a very long input without a dot quickly', () => {
    const started = Date.now();
    expect(pattern.test('a@' + 'a'.repeat(200_000))).toBe(false);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
