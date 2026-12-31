import { describe, expect, it } from 'vitest';
import { parseBlockerText, type BlockerKind } from '../../../../../src/modules/attendance/meetings/blocker-parser.js';

const kinds = (text: string): BlockerKind[] => parseBlockerText(text).map((e) => e.kind);

describe('parseBlockerText: did not attend', () => {
  it.each([
    'did not attend the DS meeting',
    "Didn't attend the DS meeting",
    'DID NOT ATTEND THE DS MEETING',
    'did not attend DS meeting',
    'did   not  attend   the   DS   meeting',
    'did not attend the DS meeting.',
    'Did not attend the DS meeting!!',
    'did not attend the daily scrum',
    'did not attend the Daily Sprint meeting',
    'did not attend the daily stand-up',
    'did not attend the daily standup meeting',
    'has not attended the DS meeting',
    'absent from the DS meeting',
    'Absent from DS meeting today',
    'missed the DS meeting',
    'Missed DS meeting',
    'Didn’t attend the DS meeting', // curly apostrophe
    'Blocked by VPN. Did not attend the DS meeting.',
  ])('%s', (text) => {
    expect(kinds(text)).toEqual(['NOT_ATTENDED']);
  });
});

describe('parseBlockerText: not on time', () => {
  it.each([
    'did not join the DS meeting on time',
    "didn't join the DS meeting on time",
    'Did not join DS meeting in time',
    'did not join the DS meeting timely',
    'joined the DS meeting late',
    'Joined DS meeting late',
    'late to the DS meeting',
    'late for DS meeting',
    'Late to the daily scrum',
    'not timely join',
    'Not Timely Join',
    'did not join timely',
    'DID NOT JOIN THE DS MEETING ON TIME',
  ])('%s', (text) => {
    expect(kinds(text)).toEqual(['NOT_ON_TIME']);
  });
});

describe('parseBlockerText: DS file not updated', () => {
  it.each([
    'DS file not updated on time',
    'ds file not updated',
    'DS file not updated.',
    'did not update the DS file on time',
    "didn't update the DS file on time",
    "Didn't update DS file",
    'The DS file was not updated',
    'daily scrum file not updated on time',
    'DS sheet not updated on time',
  ])('%s', (text) => {
    expect(kinds(text)).toEqual(['FILE_NOT_UPDATED_ON_TIME']);
  });
});

describe('parseBlockerText: several notes in one cell', () => {
  it('semicolon', () => {
    expect(kinds('did not attend the DS meeting; DS file not updated on time')).toEqual([
      'NOT_ATTENDED',
      'FILE_NOT_UPDATED_ON_TIME',
    ]);
  });
  it('comma', () => {
    expect(kinds('joined the DS meeting late, DS file not updated on time')).toEqual(['NOT_ON_TIME', 'FILE_NOT_UPDATED_ON_TIME']);
  });
  it('new line', () => {
    expect(kinds('late to the DS meeting\nDS file not updated')).toEqual(['NOT_ON_TIME', 'FILE_NOT_UPDATED_ON_TIME']);
  });
  it('the word "and"', () => {
    expect(kinds('did not attend the DS meeting and did not update the DS file on time')).toEqual([
      'NOT_ATTENDED',
      'FILE_NOT_UPDATED_ON_TIME',
    ]);
  });
  it('the same kind twice gives one event', () => {
    expect(kinds('DS file not updated; did not update the DS file on time')).toEqual(['FILE_NOT_UPDATED_ON_TIME']);
  });
  it('unrelated notes around a match are ignored', () => {
    expect(kinds('Waiting for API access; did not attend the DS meeting; laptop slow')).toEqual(['NOT_ATTENDED']);
  });
});

describe('parseBlockerText: did not attend is never also late', () => {
  it('one sentence', () => {
    expect(kinds('did not attend the DS meeting')).not.toContain('NOT_ON_TIME');
  });
  it('same cell, two notes', () => {
    expect(kinds('did not attend the DS meeting; late to the DS meeting')).toEqual(['NOT_ATTENDED']);
  });
  it('"missed" with "late" in one cell', () => {
    expect(kinds('missed the DS meeting and joined the DS meeting late')).toEqual(['NOT_ATTENDED']);
  });
});

describe('parseBlockerText: text that is not a Teams or DS note', () => {
  it.each([
    '',
    '   ',
    'waiting for API access',
    'Blocked by VPN',
    'Server is down',
    'attended the DS meeting',
    'did not miss the DS meeting',
    'late deployment of the build',
    'ds',
    'meeting',
    'updated the DS file',
    'did not attend the client workshop', // not a DS meeting
    'did not join the DS meeting', // ambiguous: not "on time", not "attend": no event
  ])('"%s" gives no event', (text) => {
    expect(parseBlockerText(text)).toEqual([]);
  });

  it('a value that is not text gives no event', () => {
    expect(parseBlockerText(undefined as unknown as string)).toEqual([]);
    expect(parseBlockerText(null as unknown as string)).toEqual([]);
    expect(parseBlockerText(42 as unknown as string)).toEqual([]);
  });
});
