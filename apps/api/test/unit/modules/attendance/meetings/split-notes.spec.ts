import { describe, expect, it } from 'vitest';
import { allStrings, differing, elapsedMs, seededStrings } from '../../../../support/testing/string-cases.js';
import { parseBlockerText, splitNotes } from '../../../../../src/modules/attendance/meetings/blocker-parser.js';

/** The pattern that splitNotes replaced. It stays here as the reference: both must give the same pieces for every input. */
const LEGACY = /[;,.\n\r]+|\s+and\s+/i;

describe('splitNotes', () => {
  it.each([
    ['', ['']],
    ['one note', ['one note']],
    ['late, VPN down; and forgot', ['late', ' VPN down', '', 'forgot']],
    ['a and b', ['a', 'b']],
    ['a AND b', ['a', 'b']],
    ['a   and   b', ['a', 'b']],
    ['a and', ['a and']],
    ['and b', ['and b']],
    ['a andb', ['a andb']],
    ['a and and b', ['a', 'and b']],
    ['a.b', ['a', 'b']],
    ['a...b', ['a', 'b']],
    ['a\r\nb', ['a', 'b']],
    ['a \n and b', ['a', 'b']],
    ['Tom and Jerry and Spike', ['Tom', 'Jerry', 'Spike']],
    [';a;', ['', 'a', '']],
    ['brand new', ['brand new']],
  ])('%j', (text, expected) => {
    expect(splitNotes(text)).toEqual(expected);
    expect(text.split(LEGACY)).toEqual(expected);
  });

  it('gives the same pieces as the old pattern for every short text made of separators, spaces and the letters of "and"', () => {
    const alphabet = [';', ',', '.', '\n', '\r', ' ', '\t', '\u00a0', 'a', 'n', 'd', 'A', 'x'];
    expect(differing(allStrings(alphabet, 5), (text) => splitNotes(text), (text) => text.split(LEGACY))).toEqual([]);
  });

  it('gives the same pieces as the old pattern for 20000 longer pseudo-random texts', () => {
    const alphabet = [' ', '  ', 'and', ' and ', 'AND', 'An', '; ', ',', '.', '\n', '\r\n', 'word', 'did not attend', 'é', '\u2028', 'd'];
    expect(differing(seededStrings(alphabet, 20000, 25), (text) => splitNotes(text), (text) => text.split(LEGACY))).toEqual([]);
  });

  it('finishes a 100,000-character cell in under 1000 ms', () => {
    const hostile = ['a' + ' '.repeat(100_000) + 'b', ' '.repeat(100_000), 'a' + ' \n'.repeat(50_000), ' and'.repeat(25_000), ' '.repeat(50_000) + 'and' + ' '.repeat(50_000)];
    for (const text of hostile) expect(elapsedMs(() => splitNotes(text))).toBeLessThan(1000);
  });

  it('parseBlockerText still reads a cell with two notes', () => {
    expect(parseBlockerText('did not attend the DS meeting and had a VPN problem').map((event) => event.kind)).toContain('NOT_ATTENDED');
  });
});
