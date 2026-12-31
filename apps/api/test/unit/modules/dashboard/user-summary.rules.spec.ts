import { describe, expect, it } from 'vitest';
import { MAX_SUMMARY_USERS, parseUserIds, sprintSummary, sprintWindowStart } from '../../../../src/modules/dashboard/user-summary.rules.js';

/** Wednesday 2 December 2026. The weekend of the project is Friday and Saturday. */
const TODAY = '2026-12-02';
const base = { today: TODAY, onboardDate: '2026-11-01', holidays: new Set<string>(), submittedDates: [], tasks: [] };

describe('sprintWindowStart', () => {
  it('starts 13 days before today, so the window is 14 days with today included', () => {
    expect(sprintWindowStart(TODAY)).toBe('2026-11-19');
  });
});

describe('sprintSummary', () => {
  it('counts the workdays of the window without Fridays and Saturdays', () => {
    // 19 Nov (Thu) to 2 Dec (Wed): 14 days, 2 Fridays and 2 Saturdays.
    expect(sprintSummary(base)).toMatchObject({ from: '2026-11-19', to: TODAY, workdays: 10 });
  });

  it('leaves out a public holiday and the days before onboarding', () => {
    const result = sprintSummary({ ...base, holidays: new Set(['2026-11-24']), onboardDate: '2026-11-22' });
    // From Sunday 22 Nov: 22, 23, 25, 26, 29, 30, 1, 2. The 24th is the holiday; the 27th and 28th are the weekend.
    expect(result.workdays).toBe(8);
  });

  it('counts the submitted days of the window only', () => {
    const result = sprintSummary({ ...base, submittedDates: ['2026-11-30', '2026-12-01', '2026-11-01'] });
    expect(result.submittedDays).toBe(2);
  });

  it('never counts more submitted days than workdays: weekend, holiday and pre-onboarding submissions are left out', () => {
    const result = sprintSummary({
      ...base,
      holidays: new Set(['2026-11-24']),
      submittedDates: [
        '2026-11-30', // Monday: a workday
        '2026-11-24', // the public holiday
        '2026-11-27', // Friday: weekend
        '2026-11-28', // Saturday: weekend
      ],
    });
    expect(result.submittedDays).toBe(1);
    expect(result.submittedDays).toBeLessThanOrEqual(result.workdays);
  });

  it('leaves out a submission from before the onboarding date', () => {
    const result = sprintSummary({ ...base, onboardDate: '2026-12-01', submittedDates: ['2026-11-30', '2026-12-01'] });
    expect(result.submittedDays).toBe(1);
  });

  it('counts tasks and done tasks', () => {
    const result = sprintSummary({
      ...base,
      tasks: [{ done: true }, { done: true }, { done: false }, { done: true }],
    });
    expect(result).toMatchObject({ tasks: 4, tasksDone: 3 });
    expect(result).not.toHaveProperty('verified');
    expect(result).not.toHaveProperty('awaiting');
  });

  it('answers zeros for a user with no sprint data', () => {
    expect(sprintSummary(base)).toMatchObject({ submittedDays: 0, tasks: 0, tasksDone: 0 });
  });
});

describe('parseUserIds', () => {
  it('reads a comma-separated list, trims it and removes duplicates', () => {
    expect(parseUserIds('BS23001, BS23002,BS23001')).toEqual(['BS23001', 'BS23002']);
  });

  it.each([undefined, '', ' , ', 'BS23001;DROP', 'a b', `${'X'.repeat(33)}`])('refuses %j', (raw) => {
    expect(parseUserIds(raw)).toBeNull();
  });

  it('refuses more than the maximum number of users', () => {
    const many = Array.from({ length: MAX_SUMMARY_USERS + 1 }, (_, i) => `BS${i}`).join(',');
    expect(parseUserIds(many)).toBeNull();
    expect(parseUserIds(many.split(',').slice(0, MAX_SUMMARY_USERS).join(','))).toHaveLength(MAX_SUMMARY_USERS);
  });
});
