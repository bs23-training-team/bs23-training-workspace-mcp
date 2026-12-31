import { allStrings, differing, elapsedMs, seededStrings } from '../../../support/testing/string-cases.js';
import { summaryBulletText, summaryBullets } from '../../../../src/modules/course/course-assessment.js';

/** The pattern that summaryBulletText replaced. It stays here as the reference: both must answer the same for every input. */
const LEGACY = /^\s*[-*]\s+(.+?)\s*$/;
const legacy = (line: string): string | null => LEGACY.exec(line)?.[1] ?? null;

describe('summaryBulletText', () => {
  it.each([
    ['- one', 'one'],
    ['* two', 'two'],
    ['  -   three   ', 'three'],
    ['- with  inner   spaces  ', 'with  inner   spaces'],
    ['- windows line\r', 'windows line'],
    ['-no space', null],
    ['text', null],
    ['', null],
    ['-', null],
    ['- ', null],
    ['-  ', ' '],
    ['-   ', ' '],
    ['-  \r', ' '],
    ['- \r', null],
    ['- a\u2028b', null],
    ['- a\nb', null],
    ['+ plus', null],
  ])('%j -> %j', (line, expected) => {
    expect(summaryBulletText(line)).toBe(expected);
    expect(legacy(line)).toBe(expected);
  });

  it('answers like the old pattern for every short line made of marker, space, letter and line-break characters', () => {
    const alphabet = ['-', '*', ' ', '\t', '\n', '\r', '\u2028', '\u00a0', 'a', 'b'];
    expect(differing(allStrings(alphabet, 6), (line) => summaryBulletText(line), (line) => legacy(line))).toEqual([]);
  });

  it('answers like the old pattern for 20000 longer pseudo-random lines', () => {
    const alphabet = ['- ', '* ', ' ', '  ', 'a', 'word', '\r', '\n', '\u2028', '\t', '-', 'é'];
    expect(differing(seededStrings(alphabet, 20000, 30), (line) => summaryBulletText(line), (line) => legacy(line))).toEqual([]);
  });

  it('finishes a 100,000-character hostile line in under 1000 ms', () => {
    const hostile = ['- a' + ' '.repeat(100_000) + 'x', '- ' + ' b'.repeat(50_000) + ' \u2028', '-' + ' '.repeat(100_000) + '\r', ' '.repeat(100_000) + 'x', '- ' + 'a '.repeat(50_000)];
    for (const line of hostile) expect(elapsedMs(() => summaryBulletText(line))).toBeLessThan(1000);
  });

  it('keeps summaryBullets working on a whole lesson, even with a hostile bullet in it', () => {
    const md = '## Summary\n- one\r\n* two\n- a' + ' '.repeat(100_000) + 'x\n## End\n- no';
    let bullets: string[] = [];
    expect(elapsedMs(() => (bullets = summaryBullets(md)))).toBeLessThan(1000);
    expect(bullets[0]).toBe('one');
    expect(bullets[1]).toBe('two');
    expect(bullets).toHaveLength(3);
  });
});
