import { discardDraftOnCancel } from '../../../../src/modules/course/course-draft-cancel.js';

const outlineTask = { id: 'T1', workspaceId: 'W1', kind: 'COURSE_OUTLINE', targetId: 'D1', status: 'CANCELLED' } as never;
const lessonTask = { id: 'T2', workspaceId: 'W1', kind: 'COURSE_LESSON', targetId: 'L1', status: 'CANCELLED' } as never;
const draft = (status: string) => ({ id: 'D1', status });

function tx(over: Record<string, unknown> = {}) {
  return {
    $executeRaw: vi.fn().mockResolvedValue(1),
    aiCourseDraft: { findFirst: vi.fn().mockResolvedValue(draft('WRITING')), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    aiCourseLessonDraft: { findFirst: vi.fn().mockResolvedValue({ draftId: 'D1' }), findMany: vi.fn().mockResolvedValue([{ id: 'L1' }, { id: 'L2' }]), deleteMany: vi.fn() },
    aiTask: { findMany: vi.fn().mockResolvedValue([{ id: 'T9' }]), findFirst: vi.fn() },
    ...over,
  };
}

describe('discardDraftOnCancel', () => {
  it('at WRITING takes the lesson lock, deletes lessons then the draft, names the other open tasks and says the work was discarded', async () => {
    const t = tx();
    const effect = await discardDraftOnCancel(t as never, lessonTask);
    expect(t.$executeRaw).toHaveBeenCalledTimes(1);
    expect(t.aiTask.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ workspaceId: 'W1', targetId: { in: ['D1', 'L1', 'L2'] }, id: { not: 'T2' } }),
    }));
    expect(t.aiCourseLessonDraft.deleteMany).toHaveBeenCalledWith({ where: { draftId: 'D1', workspaceId: 'W1' } });
    expect(t.aiCourseDraft.deleteMany).toHaveBeenCalledWith({ where: { id: 'D1', workspaceId: 'W1', status: { in: ['OUTLINING', 'WRITING'] } } });
    expect(effect).toEqual({ alsoCancel: ['T9'], discarded: true });
  });

  it('at OUTLINING works from the outline task', async () => {
    const t = tx({ aiCourseDraft: { findFirst: vi.fn().mockResolvedValue(draft('OUTLINING')), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) } });
    expect(await discardDraftOnCancel(t as never, outlineTask)).toMatchObject({ discarded: true });
    expect(t.aiCourseLessonDraft.findFirst).not.toHaveBeenCalled();
  });

  it.each(['ASSEMBLING', 'WRITING_ASSESSMENT', 'DONE'])('deletes nothing and keeps the task at %s (no discarded flag)', async (status) => {
    const t = tx({ aiCourseDraft: { findFirst: vi.fn().mockResolvedValue(draft(status)), deleteMany: vi.fn() } });
    expect(await discardDraftOnCancel(t as never, outlineTask)).toBeUndefined();
    expect(t.aiCourseLessonDraft.deleteMany).not.toHaveBeenCalled();
    expect(t.aiCourseDraft.deleteMany).not.toHaveBeenCalled();
  });

  it('does nothing when the draft or the lesson is already gone', async () => {
    const gone = tx({ aiCourseDraft: { findFirst: vi.fn().mockResolvedValue(null), deleteMany: vi.fn() } });
    expect(await discardDraftOnCancel(gone as never, outlineTask)).toBeUndefined();
    const noLesson = tx({ aiCourseLessonDraft: { findFirst: vi.fn().mockResolvedValue(null) } });
    expect(await discardDraftOnCancel(noLesson as never, lessonTask)).toBeUndefined();
  });
});

describe('a draft that moved on while the cancel ran', () => {
  it('does not report the work as discarded when the draft row was not deleted', async () => {
    const t = tx({ aiCourseDraft: { findFirst: vi.fn().mockResolvedValue(draft('WRITING')), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) } });
    expect(await discardDraftOnCancel(t as never, outlineTask)).toBeUndefined();
  });
});
