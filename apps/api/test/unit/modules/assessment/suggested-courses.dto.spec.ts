import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AssignSuggestedCourseDto, DismissSuggestedCourseDto } from '../../../../src/modules/assessment/suggested-courses.dto.js';

const check = (userIds: string[]) => validate(plainToInstance(AssignSuggestedCourseDto, { courseId: 'c1', userIds }));
const ids = (n: number) => Array.from({ length: n }, (_, i) => `U${i}`);

describe('AssignSuggestedCourseDto', () => {
  it('accepts 1 to 50 trainees', async () => {
    expect(await check(ids(1))).toEqual([]);
    expect(await check(ids(50))).toEqual([]);
  });

  it('refuses 51 trainees, none, and a repeated id', async () => {
    expect((await check(ids(51))).map((e) => e.property)).toEqual(['userIds']);
    expect((await check([])).map((e) => e.property)).toEqual(['userIds']);
    expect((await check(['U1', 'U1'])).map((e) => e.property)).toEqual(['userIds']);
  });
});

describe('DismissSuggestedCourseDto', () => {
  const dismissCheck = (key: unknown) => validate(plainToInstance(DismissSuggestedCourseDto, { key }));
  it('needs a key of 1 to 300 characters', async () => {
    expect(await dismissCheck('react basics')).toEqual([]);
    expect((await dismissCheck('')).length).toBe(1);
    expect((await dismissCheck(undefined)).length).toBeGreaterThan(0);
    expect((await dismissCheck('x'.repeat(301))).length).toBe(1);
    expect((await dismissCheck(5)).length).toBeGreaterThan(0);
  });
});
