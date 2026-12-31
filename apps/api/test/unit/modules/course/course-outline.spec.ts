import { describe, expect, it } from 'vitest';
import { OutlineError, validateOutline } from '../../../../src/modules/course/course-outline.js';

const good = () => ({
  description: 'A course',
  targetSkills: ['React', 'Hooks'],
  modules: [
    { title: 'Basics', description: 'The basics', lessons: ['One', 'Two'] },
    { title: 'Advanced', description: 'More', lessons: ['Three', 'Four'] },
  ],
});

const message = (result: unknown) => {
  try {
    validateOutline(result, 2, 2);
  } catch (e) {
    if (e instanceof OutlineError) return e.message;
    throw e;
  }
  return null;
};

describe('validateOutline', () => {
  it('accepts a good outline and trims the titles', () => {
    const outline = good();
    outline.modules[0].lessons[0] = '  One  ';
    expect(validateOutline(outline, 2, 2).modules[0].lessons[0]).toBe('One');
  });

  it('wants exactly the module and lesson counts', () => {
    const few = good();
    few.modules.pop();
    expect(message(few)).toBe('modules must be a list of exactly 2 modules.');
    const lessons = good();
    lessons.modules[1].lessons.push('Five');
    expect(message(lessons)).toBe('module 2: lessons must be a list of exactly 2 titles.');
  });

  it('rejects empty, long and duplicate titles, naming the place only', () => {
    const empty = good();
    empty.modules[0].lessons[1] = '   ';
    expect(message(empty)).toBe('module 1, lesson 2: the title must be a string of 1 to 200 characters.');
    const long = good();
    long.modules[1].title = 'x'.repeat(201);
    expect(message(long)).toBe('module 2: the title must be a string of 1 to 200 characters.');
    const dup = good();
    dup.modules[1].lessons[0] = 'one';
    expect(message(dup)).toBe('module 2, lesson 1: the title is already used by module 1, lesson 1.');
  });

  it('checks the description and the target skills', () => {
    const description = { ...good(), description: 'x'.repeat(1001) };
    expect(message(description)).toContain('description must be a string of at most 1000');
    expect(message({ ...good(), targetSkills: [] })).toContain('targetSkills must be a list of 1 to 8');
    expect(message({ ...good(), targetSkills: Array.from({ length: 9 }, () => 'a') })).toContain('1 to 8');
    expect(message({ ...good(), targetSkills: ['ok', ''] })).toBe('targetSkills item 2 must be a string of 1 to 60 characters.');
  });

  it('never repeats submitted text in a message', () => {
    const secret = 'SECRET-TEXT-123';
    const bad = good();
    bad.modules[0].lessons = [secret];
    expect(message(bad)).not.toContain(secret);
    const dup = good();
    dup.modules[1].lessons[0] = dup.modules[0].lessons[0];
    dup.modules[0].lessons[0] = secret;
    dup.modules[1].lessons[0] = secret;
    expect(message(dup)).not.toContain(secret);
    expect(message('not an object')).toBe('The result must be an object.');
  });
});
