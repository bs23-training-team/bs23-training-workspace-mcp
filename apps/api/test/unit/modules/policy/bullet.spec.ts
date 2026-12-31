import { describe, expect, it } from 'vitest';
import { allStrings, differing, elapsedMs, seededStrings } from '../../../support/testing/string-cases.js';
import { bulletText } from '../../../../src/modules/policy/bullet.js';
import { sectionize, type PdfPageText } from '../../../../src/modules/policy/sectionize.js';

/** The pattern that bulletText replaced. It stays here as the reference: both must answer the same for every input. */
const LEGACY = /^\s*(?:[•●▪■◦‣·–—*-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s+(.*\S.*)$/;
const legacy = (line: string): string | null => LEGACY.exec(line)?.[1] ?? null;

describe('bulletText', () => {
  it.each([
    ['- text', 'text'],
    ['* text', 'text'],
    ['• text', 'text'],
    ['  –   spaced out  ', 'spaced out  '],
    ['1. first', 'first'],
    ['(2) second', 'second'],
    ['a) third', 'third'],
    ['(b). odd', null],
    ['12. twelve', 'twelve'],
    ['1234. four digits', null],
    ['-text', null],
    ['1.text', null],
    ['text', null],
    ['', null],
    ['   ', null],
    ['-', null],
    ['- ', null],
    ['-    ', null],
    ['- a\nb', null],
    ['- a\r', null],
    ['\n- a', 'a'],
    ['-\t\tx', 'x'],
  ])('%j -> %j', (line, expected) => {
    expect(bulletText(line)).toBe(expected);
    expect(legacy(line)).toBe(expected);
  });

  it('answers like the old pattern for every short line made of marker, space, letter and line-break characters', () => {
    const alphabet = ['-', '*', '•', '(', ')', '.', '1', 'a', ' ', '\t', '\n', '\r', '\u2028', 'x'];
    expect(differing(allStrings(alphabet, 5), (line) => bulletText(line), (line) => legacy(line))).toEqual([]);
  });

  it('answers like the old pattern for 20000 longer pseudo-random lines', () => {
    const alphabet = ['-', '- ', '1', '. ', ' ', '  ', 'a', ')', '(', '\n', '\r', 'é', '\u00a0', '–', '12'];
    expect(differing(seededStrings(alphabet, 20000, 30), (line) => bulletText(line), (line) => legacy(line))).toEqual([]);
  });

  it('finishes a 100,000-character hostile line in under 1000 ms', () => {
    const hostile = ['- ' + ' '.repeat(100_000), '-' + ' '.repeat(100_000) + '\r', ' '.repeat(100_000) + 'x', '1.' + ' '.repeat(50_000) + '\n' + ' '.repeat(50_000), '(' + '('.repeat(100_000)];
    for (const line of hostile) {
      expect(elapsedMs(() => bulletText(line))).toBeLessThan(1000);
    }
  });
});

describe('sectionize with a hostile line', () => {
  const page = (...lines: string[]): PdfPageText => ({
    pageNumber: 1,
    height: 800,
    items: lines.map((str, i) => ({ str, x: 50, y: 700 - i * 14, width: 300, size: 11 })),
  });

  it('turns bullet lines into a list, as before', () => {
    const result = sectionize([page('1. Rules', '- first item', '- second item', 'A closing paragraph here.')]);
    expect(JSON.stringify(result.content)).toContain('"type":"list"');
    expect(JSON.stringify(result.content)).toContain('first item');
  });

  it('reads a page with a 100,000-character line of spaces in under 1000 ms of its own work', () => {
    const pages = [page('Intro', '- ' + ' '.repeat(100_000), '- real item')];
    expect(elapsedMs(() => sectionize(pages))).toBeLessThan(1000);
  });
});
