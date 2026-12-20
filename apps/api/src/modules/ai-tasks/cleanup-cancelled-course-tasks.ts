import type { PrismaService } from '../../prisma/prisma.service.js';

/** The kinds a cancel deletes together with their draft (see course/course-draft-cancel.ts). */
const DRAFT_KINDS = ['COURSE_OUTLINE', 'COURSE_LESSON'] as const;

export type CleanupPlan = {
  /** Cancelled outline and lesson tasks whose draft is gone: these are deleted, with their events. */
  tasks: { id: string; kind: (typeof DRAFT_KINDS)[number] }[];
  events: number;
  /** Cancelled COURSE_ASSESSMENT tasks: only listed, never deleted (the course exists and the PM can still retry them). */
  keptAssessmentTasks: number;
};

type Client = Pick<PrismaService, 'aiTask' | 'aiTaskEvent' | 'aiCourseDraft' | 'aiCourseLessonDraft'>;

/** What the cleanup would delete. Reads only. */
export async function planCleanup(prisma: Client): Promise<CleanupPlan> {
  const cancelled = await prisma.aiTask.findMany({
    where: { status: 'CANCELLED', kind: { in: [...DRAFT_KINDS] } },
    select: { id: true, kind: true, targetId: true },
  });
  const targets = (kind: (typeof DRAFT_KINDS)[number]) => [...new Set(cancelled.filter((task) => task.kind === kind).map((task) => task.targetId))];
  const [drafts, lessons] = await Promise.all([
    prisma.aiCourseDraft.findMany({ where: { id: { in: targets('COURSE_OUTLINE') } }, select: { id: true } }),
    prisma.aiCourseLessonDraft.findMany({ where: { id: { in: targets('COURSE_LESSON') } }, select: { id: true } }),
  ]);
  const present = new Set([...drafts, ...lessons].map((row) => row.id));
  const tasks = cancelled.filter((task) => !present.has(task.targetId)).map(({ id, kind }) => ({ id, kind: kind as (typeof DRAFT_KINDS)[number] }));
  const [events, keptAssessmentTasks] = await Promise.all([
    tasks.length ? prisma.aiTaskEvent.count({ where: { taskId: { in: tasks.map((task) => task.id) } } }) : 0,
    prisma.aiTask.count({ where: { status: 'CANCELLED', kind: 'COURSE_ASSESSMENT' } }),
  ]);
  return { tasks, events, keptAssessmentTasks };
}

/** Deletes the planned tasks and their events in one transaction (events first: the foreign key restricts). */
export async function applyCleanup(prisma: PrismaService, plan: CleanupPlan): Promise<{ tasks: number; events: number }> {
  const ids = plan.tasks.map((task) => task.id);
  if (ids.length === 0) return { tasks: 0, events: 0 };
  return prisma.$transaction(async (tx) => {
    // Only tasks that are still CANCELLED: a task someone retried since the plan was made is left alone.
    const still = await tx.aiTask.findMany({ where: { id: { in: ids }, status: 'CANCELLED' }, select: { id: true } });
    const keep = still.map((row) => row.id);
    const events = await tx.aiTaskEvent.deleteMany({ where: { taskId: { in: keep } } });
    const tasks = await tx.aiTask.deleteMany({ where: { id: { in: keep }, status: 'CANCELLED' } });
    return { tasks: tasks.count, events: events.count };
  });
}
