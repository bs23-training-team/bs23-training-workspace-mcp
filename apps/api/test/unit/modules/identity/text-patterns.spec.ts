import { describe, expect, it } from 'vitest';
import { allStrings, differing, elapsedMs, seededStrings } from '../../../support/testing/string-cases.js';
import { slugify } from '../../../../src/modules/identity/account.js';
import { isEmailFormat } from '../../../../src/modules/identity/email.js';
import { trimChar, trimEndChar } from '../../../../src/modules/identity/text.js';
import { clearAuthCookies, REFRESH_COOKIE } from '../../../../src/modules/identity/auth-cookies.js';
import { webAppUrl } from '../../../../src/modules/identity/identity-env.js';
import { resolveMailProvider } from '../../../../src/modules/identity/mail-config.js';

/** The patterns these helpers replaced. They stay here as the reference: old and new must agree for every input. */
const LEGACY_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LEGACY_MAIL_FROM = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const legacyTrailingSlashes = (value: string) => value.replace(/\/+$/, '');
const legacyTrimDashes = (value: string) => value.replace(/^-+|-+$/g, '');

describe('trimEndChar', () => {
  it.each([
    ['', ''],
    ['/', ''],
    ['///', ''],
    ['http://localhost:4000', 'http://localhost:4000'],
    ['http://localhost:4000/', 'http://localhost:4000'],
    ['http://localhost:4000///', 'http://localhost:4000'],
    ['/a/', '/a'],
    ['a/\n', 'a/\n'],
    ['  /', '  '],
  ])('%j -> %j', (value, expected) => {
    expect(trimEndChar(value, '/')).toBe(expected);
    expect(legacyTrailingSlashes(value)).toBe(expected);
  });

  it('answers like the old pattern for every short text of slashes, letters and spaces', () => {
    expect(differing(allStrings(['/', 'a', ' ', '\n', '-'], 7), (value) => trimEndChar(value, '/'), (value) => legacyTrailingSlashes(value))).toEqual([]);
  });

  it('finishes 100,000 slashes in the middle of a text in under 1000 ms', () => {
    const hostile = '/'.repeat(100_000) + 'a';
    expect(elapsedMs(() => trimEndChar(hostile, '/'))).toBeLessThan(1000);
    expect(trimEndChar(hostile, '/')).toBe(hostile);
    expect(trimEndChar('a' + '/'.repeat(100_000), '/')).toBe('a');
  });
});

describe('trimChar', () => {
  it.each([
    ['', ''],
    ['-', ''],
    ['---', ''],
    ['-a-', 'a'],
    ['--a--b--', 'a--b'],
    ['a', 'a'],
    ['-a b-', 'a b'],
  ])('%j -> %j', (value, expected) => {
    expect(trimChar(value, '-')).toBe(expected);
    expect(legacyTrimDashes(value)).toBe(expected);
  });

  it('answers like the old pattern for every short text of dashes, letters and spaces', () => {
    expect(differing(allStrings(['-', 'a', ' ', '\n'], 8), (value) => trimChar(value, '-'), (value) => legacyTrimDashes(value))).toEqual([]);
  });

  it('finishes 100,000 dashes in under 1000 ms', () => {
    expect(elapsedMs(() => trimChar('-'.repeat(100_000) + 'a' + '-'.repeat(100_000) + 'b', '-'))).toBeLessThan(1000);
  });
});

describe('slugify', () => {
  it.each([
    ['Jane Doe', 'jane-doe'],
    ['  Jane   Doe  ', 'jane-doe'],
    ['BS23 Training!', 'bs23-training'],
    ['Zoë Müller', 'zoe-muller'],
    ['---', 'workspace'],
    ['', 'workspace'],
    ['!!!', 'workspace'],
    ['a'.repeat(60), 'a'.repeat(40)],
    ['a'.repeat(39) + ' b', 'a'.repeat(39) + '-'],
  ])('%j -> %j', (name, expected) => {
    expect(slugify(name)).toBe(expected);
  });

  it('finishes a 100,000-character name in under 1000 ms', () => {
    expect(elapsedMs(() => slugify('-'.repeat(100_000) + 'x' + ' '.repeat(100_000)))).toBeLessThan(1000);
  });
});

describe('isEmailFormat', () => {
  it.each([
    ['name@company.com', true],
    ['a@b.c', true],
    ['a@b.c.d', true],
    ['a@.b.c', true],
    ['a@b..c', true],
    ['a.b@c.d', true],
    ['', false],
    ['a', false],
    ['@b.c', false],
    ['a@', false],
    ['a@b', false],
    ['a@b.', false],
    ['a@.c', false],
    ['a@@b.c', false],
    ['a@b@c.d', false],
    ['a b@c.d', false],
    ['a@b.c ', false],
    ['a@b.c\n', false],
    ['a@b.c\u00a0', false],
  ])('%j -> %j', (value, expected) => {
    expect(isEmailFormat(value)).toBe(expected);
    expect(LEGACY_EMAIL.test(value)).toBe(expected);
    expect(LEGACY_MAIL_FROM.test(value)).toBe(expected);
  });

  it('answers like the old pattern for every short text made of the characters that matter', () => {
    expect(differing(allStrings(['a', '@', '.', ' ', '\n', '\u00a0'], 7), (value) => isEmailFormat(value), (value) => LEGACY_EMAIL.test(value))).toEqual([]);
  });

  it('answers like the old pattern for 20000 longer pseudo-random texts', () => {
    expect(differing(seededStrings(['a', 'b', '@', '.', '.', ' ', 'é', 'co', '\t'], 20000, 25), (value) => isEmailFormat(value), (value) => LEGACY_EMAIL.test(value))).toEqual([]);
  });

  it('finishes a 100,000-character hostile address in under 1000 ms', () => {
    for (const value of ['a@' + '.'.repeat(100_000) + ' ', 'a@' + 'b'.repeat(100_000), 'a@b' + '.'.repeat(100_000), 'a'.repeat(100_000), '@'.repeat(100_000)]) {
      expect(elapsedMs(() => isEmailFormat(value))).toBeLessThan(1000);
    }
  });
});

describe('callers keep their results', () => {
  it('webAppUrl drops the slashes at the end of WEB_APP_URL', () => {
    expect(webAppUrl({ get: (key: string) => (key === 'WEB_APP_URL' ? 'https://web.example.test//' : undefined) } as never)).toBe('https://web.example.test');
  });

  it('the refresh cookie path drops the slashes at the end of the prefix', () => {
    const refreshPath = (prefix?: string) => {
      let path = '';
      const res = { clearCookie: (name: string, options: { path: string }) => (path = name === REFRESH_COOKIE ? options.path : path) };
      clearAuthCookies(res as never, { get: (key: string) => (key === 'AUTH_COOKIE_PATH_PREFIX' ? prefix : undefined) } as never);
      return path;
    };
    expect(refreshPath(' /api/ ')).toBe('/api/auth/refresh');
    expect(refreshPath('/')).toBe('/auth/refresh');
    expect(refreshPath(undefined)).toBe('/api/auth/refresh');
  });

  it('the mail check still wants a sender address for Brevo', () => {
    const problems = (from: string) => resolveMailProvider({ MAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'x', MAIL_FROM: from, NODE_ENV: 'development' }).problems.map((p) => p.message);
    expect(problems('sender@company.test').join(' ')).not.toContain('MAIL_FROM');
    expect(problems('not an address').join(' ')).toContain('MAIL_FROM');
    expect(problems('').join(' ')).toContain('MAIL_FROM');
  });
});
