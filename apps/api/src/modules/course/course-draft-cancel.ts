import type { Prisma } from '../../generated/prisma/client.js';
import type { AiTaskService } from '../ai-tasks/ai-task.service.js';
import type { AiTaskActor, AiTaskCancelEffect, AiTaskRecord, AiTaskRequeueDecision, AiTaskTx } from '../ai-tasks/ai-task.types.js';

export const DRAFT_DISCARDED_MESSAGE = 'This draft was discarded. Generate the course again from the Learning Roadmap.';
const OPEN = ['QUEUED', 'CLAIMED'] as const;

type DraftRequest = { title: string; moduleCount: number; lessonsPerModule: number };

async function draftIdOf(tx: AiTaskTx, task: AiTaskRecord): Promise<string | null> {
  if (task.kind === 'COURSE_OUTLINE') return task.targetId;
  const lesson = await tx.aiCourseLessonDraft.findFirst({ where: { id: task.targetId, workspaceId: task.workspaceId }, select: { draftId: true } });
  return lesson?.draftId ?? null;
}

/**
 * Cancelling the outline or a lesson task of a draft that is still being written throws the draft away, in the cancel transaction:
 * the other open tasks of the draft are cancelled too (the queue does that from `alsoCancel`), then its lesson drafts and the draft are
 * deleted. The request (title and counts) goes on the CANCELLED events so a retry can start the course again. From ASSEMBLING on a
 * course may exist, so nothing is deleted. AiTask and AiTaskEvent rows are never deleted. Uploaded lesson files stay in storage.
 */
export async function discardDraftOnCancel(tx: AiTaskTx, task: AiTaskRecord): Promise<AiTaskCancelEffect | void> {
  const draftId = await draftIdOf(tx, task);
  if (!draftId) return;
  // The same lock a lesson save takes before it can move the draft to ASSEMBLING: one of the two wins, the other sees the result.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-course-draft-lessons:${draftId}`}))`;
  const draft = await tx.aiCourseDraft.findFirst({
    where: { id: draftId, workspaceId: task.workspaceId },
    select: { id: true, title: true, status: true, moduleCount: true, lessonsPerModule: true },
  });
  if (!draft || (draft.status !== 'OUTLINING' && draft.status !== 'WRITING')) return;

  const lessons = await tx.aiCourseLessonDraft.findMany({ where: { draftId, workspaceId: task.workspaceId }, select: { id: true } });
  const others = await tx.aiTask.findMany({
    where: {
      workspaceId: task.workspaceId,
      kind: { in: ['COURSE_OUTLINE', 'COURSE_LESSON'] },
      targetId: { in: [draft.id, ...lessons.map((lesson) => lesson.id)] },
      status: { in: [...OPEN] },
      id: { not: task.id },
    },
    select: { id: true },
  });
  await tx.aiCourseLessonDraft.deleteMany({ where: { draftId, workspaceId: task.workspaceId } });
  await tx.aiCourseDraft.deleteMany({ where: { id: draftId, workspaceId: task.workspaceId, status: { in: ['OUTLINING', 'WRITING'] } } });
  const request: DraftRequest = { title: draft.title, moduleCount: draft.moduleCount, lessonsPerModule: draft.lessonsPerModule };
  return { detail: { draftDiscarded: true, request }, alsoCancel: others.map((row) => row.id) };
}

function savedRequest(detail: unknown): DraftRequest | null {
  const request = (detail as { request?: Partial<DraftRequest> } | null)?.request;
  return request && typeof request.title === 'string' && Number.isInteger(request.moduleCount) && Number.isInteger(request.lessonsPerModule)
    ? (request as DraftRequest)
    : null;
}

/** Retry of a CANCELLED lesson task: refused once its draft is gone. */
export async function requeueLesson(tx: AiTaskTx, task: AiTaskRecord): Promise<AiTaskRequeueDecision> {
  const lesson = await tx.aiCourseLessonDraft.findFirst({ where: { id: task.targetId, workspaceId: task.workspaceId }, select: { id: true } });
  return lesson ? { action: 'proceed' } : { action: 'refuse', code: 'draft_discarded', message: DRAFT_DISCARDED_MESSAGE };
}

/**
 * Retry of a CANCELLED outline task. The draft still there: requeue as usual. The draft discarded: a NEW draft is made from the request
 * saved on the CANCELLED event, with a new outline task. The REQUEUED event of the old task keeps the new draft id, so a second retry
 * returns that draft's outline task instead of making another draft.
 */
export async function requeueOutline(tx: AiTaskTx, task: AiTaskRecord, actor: AiTaskActor, aiTasks: Pick<AiTaskService, 'enqueue'>): Promise<AiTaskRequeueDecision> {
  const { workspaceId } = task;
  const present = await tx.aiCourseDraft.findFirst({ where: { id: task.targetId, workspaceId }, select: { id: true } });
  if (present) return { action: 'proceed' };

  const earlier = await tx.aiTaskEvent.findMany({ where: { taskId: task.id, workspaceId, action: 'REQUEUED' }, orderBy: { createdAt: 'desc' } });
  for (const event of earlier) {
    const newDraftId = (event.detail as { newDraftId?: unknown } | null)?.newDraftId;
    if (typeof newDraftId !== 'string') continue;
    const outline = await tx.aiTask.findFirst({
      where: { workspaceId, kind: 'COURSE_OUTLINE', targetId: newDraftId },
      orderBy: { createdAt: 'desc' },
    });
    const draft = outline ? await tx.aiCourseDraft.findFirst({ where: { id: newDraftId, workspaceId }, select: { id: true } }) : null;
    if (outline && draft) return { action: 'replaced', task: outline, detail: { newDraftId, repeated: true } };
  }

  const cancelled = await tx.aiTaskEvent.findFirst({ where: { taskId: task.id, workspaceId, action: 'CANCELLED' }, orderBy: { createdAt: 'desc' } });
  const request = savedRequest(cancelled?.detail);
  if (!request || !actor.pmId) return { action: 'refuse', code: 'draft_discarded', message: DRAFT_DISCARDED_MESSAGE };

  const running = await tx.aiCourseDraft.findFirst({
    where: { workspaceId, title: { equals: request.title, mode: 'insensitive' }, status: { not: 'DONE' } },
    select: { id: true },
  });
  if (running) return { action: 'refuse', code: 'draft_title_running', message: 'A course with this title is already being written.' };
  const course = await tx.course.findFirst({ where: { workspaceId, title: { equals: request.title, mode: 'insensitive' } }, select: { id: true } });
  if (course) return { action: 'refuse', code: 'course_exists', message: 'A course with this title already exists.' };

  const draft = await tx.aiCourseDraft.create({
    data: { workspaceId, requestedByPmId: actor.pmId, title: request.title, moduleCount: request.moduleCount, lessonsPerModule: request.lessonsPerModule },
  });
  const { task: outline } = await aiTasks.enqueue(workspaceId, 'COURSE_OUTLINE', draft.id, tx, actor.pmId);
  const detail: Prisma.InputJsonObject = { newDraftId: draft.id };
  return { action: 'replaced', task: outline, detail };
}
