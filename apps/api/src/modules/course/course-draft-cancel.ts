import type { AiTaskCancelEffect, AiTaskRecord, AiTaskTx } from '../ai-tasks/ai-task.types.js';

const OPEN = ['QUEUED', 'CLAIMED'] as const;

async function draftIdOf(tx: AiTaskTx, task: AiTaskRecord): Promise<string | null> {
  if (task.kind === 'COURSE_OUTLINE') return task.targetId;
  const lesson = await tx.aiCourseLessonDraft.findFirst({ where: { id: task.targetId, workspaceId: task.workspaceId }, select: { draftId: true } });
  return lesson?.draftId ?? null;
}

/**
 * Cancelling the outline or a lesson task of a draft that is still being written throws the draft away, in the cancel transaction:
 * its lesson drafts and the draft are deleted, and the queue deletes this task and the other open tasks of the draft with their events
 * (`discarded`). The PM generates the course again from the board or the Learning Roadmap: there is no Retry for them. From ASSEMBLING
 * on a course may exist, so nothing is deleted and the task stays CANCELLED, with Retry. Uploaded lesson files stay in storage.
 */
export async function discardDraftOnCancel(tx: AiTaskTx, task: AiTaskRecord): Promise<AiTaskCancelEffect | void> {
  const draftId = await draftIdOf(tx, task);
  if (!draftId) return;
  // The same lock a lesson save takes before it can move the draft to ASSEMBLING: one of the two wins, the other sees the result.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-course-draft-lessons:${draftId}`}))`;
  const draft = await tx.aiCourseDraft.findFirst({
    where: { id: draftId, workspaceId: task.workspaceId },
    select: { id: true, status: true },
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
  const { count } = await tx.aiCourseDraft.deleteMany({ where: { id: draftId, workspaceId: task.workspaceId, status: { in: ['OUTLINING', 'WRITING'] } } });
  if (count === 0) return;
  return { alsoCancel: others.map((row) => row.id), discarded: true };
}
