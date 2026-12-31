import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { parseIntake } from '../../../../src/modules/assessment/intake-input.js';

const answers = { q5: 'Understand the basics', q6: 'Less than 1 month', q7: 'Have studied it but never used it' };
const body = (over: Record<string, unknown> = {}) => ({
  q1: 'Currently learning',
  q2: ['Other'],
  q2Other: 'Robotics',
  q3: ['Other'],
  q3Other: 'Platform engineer',
  q4: ['SQL', 'Other'],
  q4Other: 'Rust, Zig',
  skillAnswers: { SQL: answers, Other: answers },
  q8: ['Followed tutorials'],
  q9: 'A tutorial project',
  q10: { skills: ['SQL'], details: 'Joins are hard' },
  ...over,
});
const long = 'a'.repeat(501);

describe('parseIntake: new answers (submit)', () => {
  it('keeps the answers typed for Other', () => {
    expect(parseIntake(body())).toMatchObject({ q2Other: 'Robotics', q3Other: 'Platform engineer', q4Other: 'Rust, Zig', q9: 'A tutorial project' });
  });

  it.each([
    ['q2Other', { q2Other: long }],
    ['q3Other', { q3Other: long }],
    ['q4Other', { q4Other: long }],
    ['q9', { q9: long }],
    ['q10.details', { q10: { skills: ['SQL'], details: long } }],
    ['q9Other', { q9Other: long }],
  ])('refuses %s over 500 characters', (field, over) => {
    expect(() => parseIntake(body(over))).toThrow(BadRequestException);
    try {
      parseIntake(body(over));
    } catch (error) {
      expect(JSON.stringify((error as BadRequestException).getResponse())).toContain(field);
    }
  });

  it('accepts exactly 500 characters', () => {
    expect(parseIntake(body({ q4Other: 'a'.repeat(500) })).q4Other).toHaveLength(500);
  });

  it('keeps the skills typed for Q9 Other in their own field, and leaves it out when there are none', () => {
    expect(parseIntake(body({ q9Other: 'Kafka, Redis' }))).toMatchObject({ q9: 'A tutorial project', q9Other: 'Kafka, Redis' });
    expect('q9Other' in parseIntake(body())).toBe(false);
    expect(() => parseIntake(body({ q9Other: '  ' }))).toThrow(BadRequestException);
  });

  it('drops q9Other together with q9 when there are no projects', () => {
    const intake = parseIntake(body({ q8: ['No projects yet'], q9: undefined, q9Other: 'Kafka' }));
    expect('q9' in intake).toBe(false);
    expect('q9Other' in intake).toBe(false);
  });
});

describe('parseIntake: stored records (stored)', () => {
  it('reads an old record with a longer text and without q9Other', () => {
    const old = body({ q4Other: long, q9: long, q10: { skills: ['SQL'], details: long } });
    const intake = parseIntake(old, 'stored');
    expect(intake.q4Other).toHaveLength(501);
    expect('q9Other' in intake).toBe(false);
    expect(() => parseIntake(old)).toThrow(BadRequestException);
  });

  it('gives the same result as a new answer for a text within the limit', () => {
    expect(parseIntake(body(), 'stored')).toEqual(parseIntake(body()));
  });
});
