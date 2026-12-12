import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service.js';

/** What a learner is told when they reach for a module that is still locked. */
export const MODULE_LOCKED_MESSAGE = 'Finish the previous module to unlock this one.';

export type UnlockModule = { id: string; order: number; lessonIds: readonly string[] };

/**
 * The modules a learner may open. The first module (lowest `order`) is always open. Module N opens when every lesson of module N-1
 * is complete; a module with no lessons counts as complete. Only completed lessons count: a topic marked SELF_DONE or SKIPPED never
 * unlocks the next module. Pure: it knows nothing about the database or who is asking.
 */
export function unlockedModuleIds(modules: readonly UnlockModule[], completedLessonIds: Iterable<string>): Set<string> {
  const completed = new Set(completedLessonIds);
  const ordered = [...modules].sort((a, b) => a.order - b.order);
  const open = new Set<string>();
  ordered.forEach((module, index) => {
    if (index === 0) {
      open.add(module.id);
      return;
    }
    const previous = ordered[index - 1]!;
    if (previous.lessonIds.every((id) => completed.has(id))) open.add(module.id);
  });
  return open;
}

/** The modules of a course in order, with the ids of the ones this learner may open. Every query carries the workspace. */
export async function learnerModuleLocks(prisma: PrismaService, workspaceId: string, userId: string, courseId: string) {
  const modules = await prisma.courseModule.findMany({
    where: { courseId, workspaceId },
    orderBy: { order: 'asc' },
    select: { id: true, title: true, order: true },
  });
  const lessons = await prisma.lessonContent.findMany({
    where: { workspaceId, moduleId: { in: modules.map((m) => m.id) } },
    select: { id: true, moduleId: true },
  });
  const progress = await prisma.lessonProgress.findMany({
    where: { workspaceId, userId, lessonId: { in: lessons.map((l) => l.id) } },
    select: { lessonId: true },
  });
  const shaped = modules.map((m) => ({ id: m.id, order: m.order, lessonIds: lessons.filter((l) => l.moduleId === m.id).map((l) => l.id) }));
  const done = new Set(progress.map((p) => p.lessonId));
  const unlocked = unlockedModuleIds(shaped, done);
  // A module is complete when every one of its lessons is (an empty module counts as complete).
  const complete = new Set(shaped.filter((m) => m.lessonIds.every((id) => done.has(id))).map((m) => m.id));
  return { modules, unlocked, complete };
}

/**
 * Refuses (403) a learner who asks for a locked module. A module that does not exist in the workspace is left to the caller's own
 * 404. PM views never call this.
 */
export async function assertModuleUnlocked(prisma: PrismaService, workspaceId: string, userId: string, moduleId: string): Promise<void> {
  const module = await prisma.courseModule.findFirst({ where: { id: moduleId, workspaceId }, select: { courseId: true } });
  if (!module) return;
  const { unlocked } = await learnerModuleLocks(prisma, workspaceId, userId, module.courseId);
  if (!unlocked.has(moduleId)) throw new ForbiddenException(MODULE_LOCKED_MESSAGE);
}
