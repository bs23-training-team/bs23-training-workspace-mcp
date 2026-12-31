import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { assertModuleUnlocked, MODULE_LOCKED_MESSAGE, unlockedModuleIds } from '../../../../src/modules/course/module-unlock.js';

const modules = [
  { id: 'm1', order: 1, lessonIds: ['a', 'b'] },
  { id: 'm2', order: 2, lessonIds: ['c'] },
  { id: 'm3', order: 3, lessonIds: ['d'] },
];

describe('unlockedModuleIds', () => {
  it('always opens the first module', () => {
    expect([...unlockedModuleIds(modules, [])]).toEqual(['m1']);
  });

  it('keeps the next module locked while a lesson of the previous one is open', () => {
    expect([...unlockedModuleIds(modules, ['a'])]).toEqual(['m1']);
  });

  it('opens the next module when every lesson of the previous one is complete', () => {
    expect([...unlockedModuleIds(modules, ['a', 'b'])].sort()).toEqual(['m1', 'm2']);
    expect([...unlockedModuleIds(modules, ['a', 'b', 'c'])].sort()).toEqual(['m1', 'm2', 'm3']);
  });

  it('counts a module with no lessons as complete', () => {
    const withEmpty = [{ id: 'm1', order: 1, lessonIds: [] }, { id: 'm2', order: 2, lessonIds: ['x'] }, { id: 'm3', order: 3, lessonIds: [] }];
    expect([...unlockedModuleIds(withEmpty, [])].sort()).toEqual(['m1', 'm2']);
    expect([...unlockedModuleIds(withEmpty, ['x'])].sort()).toEqual(['m1', 'm2', 'm3']);
  });

  it('orders by order, not by the position in the list, and handles no modules', () => {
    const shuffled = [modules[2]!, modules[0]!, modules[1]!];
    expect([...unlockedModuleIds(shuffled, ['a', 'b'])].sort()).toEqual(['m1', 'm2']);
    expect(unlockedModuleIds([], []).size).toBe(0);
  });
});

describe('assertModuleUnlocked', () => {
  const prismaWith = (completed: string[]) =>
    ({
      courseModule: {
        findFirst: vi.fn().mockResolvedValue({ courseId: 'c1' }),
        findMany: vi.fn().mockResolvedValue([{ id: 'm1', title: 'One', order: 1 }, { id: 'm2', title: 'Two', order: 2 }]),
      },
      lessonContent: { findMany: vi.fn().mockResolvedValue([{ id: 'a', moduleId: 'm1' }, { id: 'c', moduleId: 'm2' }]) },
      lessonProgress: { findMany: vi.fn().mockResolvedValue(completed.map((lessonId) => ({ lessonId }))) },
    }) as never;

  it('refuses a locked module with the standard message', async () => {
    await expect(assertModuleUnlocked(prismaWith([]), 'W', 'U', 'm2')).rejects.toMatchObject({ message: MODULE_LOCKED_MESSAGE });
    await expect(assertModuleUnlocked(prismaWith([]), 'W', 'U', 'm2')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets the learner in once the previous module is complete', async () => {
    await expect(assertModuleUnlocked(prismaWith(['a']), 'W', 'U', 'm2')).resolves.toBeUndefined();
  });
});
