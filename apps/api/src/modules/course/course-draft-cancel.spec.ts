import { DRAFT_DISCARDED_MESSAGE, discardDraftOnCancel, requeueLesson, requeueOutline } from './course-draft-cancel.js';

const outlineTask = { id: 'T1', workspaceId: 'W1', kind: 'COURSE_OUTLINE', targetId: 'D1', status: 'CANCELLED' } as never;
const lessonTask = { id: 'T2', workspaceId: 'W1', kind: 'COURSE_LESSON', targetId: 'L1', status: 'CANCELLED' } as never;
const draft = (status: string) => ({ id: 'D1', title: 'Docker', status, moduleCount: 2, lessonsPerModule: 3 });

function tx(over: Record<string, unknown> = {}) {
  return {
    $executeRaw: vi.fn().mockResolvedValue(1),
    aiCourseDraft: { findFirst: vi.fn().mockResolvedValue(draft('WRITING')), deleteMany: vi.fn(), create: vi.fn() },
    aiCourseLessonDraft: { findFirst: vi.fn().mockResolvedValue({ draftId: 'D1' }), findMany: vi.fn().mockResolvedValue([{ id: 'L1' }, { id: 'L2' }]), deleteMany: vi.fn() },
    aiTask: { findMany: vi.fn().mockResolvedValue([{ id: 'T9' }]), findFirst: vi.fn() },
    aiTaskEvent: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() },
    course: { findFirst: vi.fn().mockResolvedValue(null) },
    ...over,
  };
}

describe('discardDraftOnCancel', () => {
  it('at WRITING takes the lesson lock, deletes lessons then the draft, saves the request and names the other open tasks', async () => {
    const t = tx();
    const effect = await discardDraftOnCancel(t as never, lessonTask);
    expect(t.$executeRaw).toHaveBeenCalledTimes(1);
    expect(t.aiTask.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ workspaceId: 'W1', targetId: { in: ['D1', 'L1', 'L2'] }, id: { not: 'T2' } }),
    }));
    expect(t.aiCourseLessonDraft.deleteMany).toHaveBeenCalledWith({ where: { draftId: 'D1', workspaceId: 'W1' } });
    expect(t.aiCourseDraft.deleteMany).toHaveBeenCalledWith({ where: { id: 'D1', workspaceId: 'W1', status: { in: ['OUTLINING', 'WRITING'] } } });
    expect(effect).toEqual({ detail: { draftDiscarded: true, request: { title: 'Docker', moduleCount: 2, lessonsPerModule: 3 } }, alsoCancel: ['T9'] });
  });

  it('at OUTLINING works from the outline task', async () => {
    const t = tx({ aiCourseDraft: { findFirst: vi.fn().mockResolvedValue(draft('OUTLINING')), deleteMany: vi.fn() } });
    expect(await discardDraftOnCancel(t as never, outlineTask)).toMatchObject({ detail: { draftDiscarded: true } });
    expect(t.aiCourseLessonDraft.findFirst).not.toHaveBeenCalled();
  });

  it.each(['ASSEMBLING', 'WRITING_ASSESSMENT', 'DONE'])('deletes nothing at %s', async (status) => {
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

describe('requeueLesson', () => {
  it('proceeds while the lesson draft exists and refuses with the plain message once it is gone', async () => {
    expect(await requeueLesson(tx() as never, lessonTask)).toEqual({ action: 'proceed' });
    const gone = tx({ aiCourseLessonDraft: { findFirst: vi.fn().mockResolvedValue(null) } });
    expect(await requeueLesson(gone as never, lessonTask)).toEqual({ action: 'refuse', code: 'draft_discarded', message: DRAFT_DISCARDED_MESSAGE });
    expect(DRAFT_DISCARDED_MESSAGE).toBe('This draft was discarded. Generate the course again from the Learning Roadmap.');
  });
});

describe('requeueOutline', () => {
  const actor = { workspaceId: 'W1', pmId: 'PM1' };
  const aiTasks = () => ({ enqueue: vi.fn().mockResolvedValue({ task: { id: 'N1', kind: 'COURSE_OUTLINE', targetId: 'D2' }, created: true }) });
  const gone = (over: Record<string, unknown> = {}) => {
    const find = vi.fn().mockResolvedValue(null);
    const t = tx({ aiCourseDraft: { findFirst: find, create: vi.fn().mockResolvedValue({ id: 'D2' }), deleteMany: vi.fn() }, ...over });
    t.aiTaskEvent.findFirst.mockResolvedValue({ detail: { draftDiscarded: true, request: { title: 'Docker', moduleCount: 2, lessonsPerModule: 3 } } });
    return t;
  };

  it('proceeds as today while the draft still exists', async () => {
    expect(await requeueOutline(tx() as never, outlineTask, actor, aiTasks())).toEqual({ action: 'proceed' });
  });

  it('makes a new draft with the same title and counts and a new outline task', async () => {
    const t = gone();
    const queue = aiTasks();
    const decision = await requeueOutline(t as never, outlineTask, actor, queue);
    expect(t.aiCourseDraft.create).toHaveBeenCalledWith({ data: { workspaceId: 'W1', requestedByPmId: 'PM1', title: 'Docker', moduleCount: 2, lessonsPerModule: 3 } });
    expect(queue.enqueue).toHaveBeenCalledWith('W1', 'COURSE_OUTLINE', 'D2', t, 'PM1');
    expect(decision).toMatchObject({ action: 'replaced', task: { id: 'N1' }, detail: { newDraftId: 'D2' } });
  });

  it('a second retry returns the outline task of the draft the first retry made, and creates nothing', async () => {
    const find = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'D2' });
    const t = gone({ aiCourseDraft: { findFirst: find, create: vi.fn(), deleteMany: vi.fn() } });
    t.aiTaskEvent.findMany.mockResolvedValue([{ detail: { newDraftId: 'D2' } }]);
    t.aiTask.findFirst.mockResolvedValue({ id: 'N1' });
    const queue = aiTasks();
    expect(await requeueOutline(t as never, outlineTask, actor, queue)).toMatchObject({ action: 'replaced', task: { id: 'N1' }, detail: { newDraftId: 'D2', repeated: true } });
    expect(t.aiCourseDraft.create).not.toHaveBeenCalled();
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('refuses when no request was saved, when the title is already running, or when a course has the title', async () => {
    const none = gone();
    none.aiTaskEvent.findFirst.mockResolvedValue({ detail: null });
    expect(await requeueOutline(none as never, outlineTask, actor, aiTasks())).toMatchObject({ action: 'refuse', code: 'draft_discarded' });

    const find = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'OTHER' });
    const running = gone({ aiCourseDraft: { findFirst: find, create: vi.fn(), deleteMany: vi.fn() } });
    expect(await requeueOutline(running as never, outlineTask, actor, aiTasks())).toMatchObject({ action: 'refuse', code: 'draft_title_running' });
    expect(running.aiCourseDraft.create).not.toHaveBeenCalled();

    const exists = gone({ course: { findFirst: vi.fn().mockResolvedValue({ id: 'C1' }) } });
    expect(await requeueOutline(exists as never, outlineTask, actor, aiTasks())).toMatchObject({ action: 'refuse', code: 'course_exists' });
  });
});
