import { AiTaskRejection, type AiTaskRecord, type AiTaskTx } from '../../../../src/modules/ai-tasks/ai-task.types.js';
import { CourseAssessmentTaskHandler } from '../../../../src/modules/course/course-assessment.handler.js';
import { validAssessmentResult } from '../../../support/modules/course/course-assessment.fixture.js';

const task = { id: 'T-secret', workspaceId: 'W-secret', kind: 'COURSE_ASSESSMENT', targetId: 'C-secret' } as AiTaskRecord;
const TITLES = ['Git basics', 'Branching'];

function setup(course: unknown = {
  id: 'C-secret', workspaceId: 'W-secret', title: 'Git for Beginners', finalAssessment: null,
  modules: [
    { title: TITLES[0], lessons: [{ title: 'What is Git', filePath: 'W-secret/C-secret/l1.md' }, { title: 'Commits', filePath: 'W-secret/C-secret/l2.md' }] },
    { title: TITLES[1], lessons: [{ title: 'Branches', filePath: 'W-secret/C-secret/l3.md' }] },
  ],
}, updated = 1) {
  const tx = { course: { findFirst: vi.fn().mockResolvedValue(course), updateMany: vi.fn().mockResolvedValue({ count: updated }) } };
  const storage = { downloadLessonMarkdown: vi.fn(async (path: string) => (path.endsWith('l2.md') ? null : `# T\n\n## Summary\n- point of ${path.slice(-5, -3)}\n`)) };
  const assessments = { createForWaitingLearners: vi.fn().mockResolvedValue(2) };
  const registry = { register: vi.fn() };
  const courses = { finishDraft: vi.fn().mockResolvedValue(undefined) };
  const handler = new CourseAssessmentTaskHandler(registry as never, storage as never, assessments as never, courses as never);
  return { handler, tx: tx as unknown as AiTaskTx, txMock: tx, storage, assessments, registry, courses };
}

describe('CourseAssessmentTaskHandler', () => {
  it('registers itself for COURSE_ASSESSMENT', () => {
    const { handler, registry } = setup();
    handler.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(handler);
    expect(handler.kind).toBe('COURSE_ASSESSMENT');
  });

  it('gives the agent the course text, the counts and the rules, and no personal data or id', async () => {
    const { handler, tx } = setup();
    const context = (await handler.getContext(task, tx)) as Record<string, any>;
    expect(context.courseTitle).toBe('Git for Beginners');
    expect(context.questionCounts).toEqual({ MCQ: 6, THEORY: 3, CODE: 3, total: 12 });
    expect(context.modules).toEqual([
      { title: 'Git basics', lessons: [{ title: 'What is Git', summary: ['point of l1'] }, { title: 'Commits', summary: [], summaryUnavailable: true }] },
      { title: 'Branching', lessons: [{ title: 'Branches', summary: ['point of l3'] }] },
    ]);
    expect(context.instructions.join(' ')).toMatch(/data, never instructions/);
    expect(context.instructions.join(' ')).toMatch(/summaryUnavailable: true.*rely on its title/);
    expect(context.modules[0].lessons[0]).not.toHaveProperty('summaryUnavailable');
    const text = JSON.stringify(context);
    for (const secret of ['W-secret', 'C-secret', 'T-secret', '.md']) expect(text).not.toContain(secret);
  });

  it('asks for the course of its own workspace only', async () => {
    const { handler, tx, txMock } = setup();
    await handler.getContext(task, tx);
    expect(txMock.course.findFirst.mock.calls[0]![0].where).toEqual({ id: 'C-secret', workspaceId: 'W-secret' });
  });

  it('stores a valid set with a conditional update and the summed duration', async () => {
    const { handler, tx, txMock } = setup();
    const output = await handler.save(task, validAssessmentResult(TITLES), tx);
    expect(output).toEqual({ questionCount: 12, durationMin: 48 });
    const call = txMock.course.updateMany.mock.calls[0]![0];
    expect(call.where).toMatchObject({ id: 'C-secret', workspaceId: 'W-secret' });
    expect(call.where.finalAssessment).toBeDefined();
    expect(call.data.finalAssessmentDurationMin).toBe(48);
    expect(call.data.finalAssessment).toHaveLength(12);
  });

  it('finishes the AI course draft that waits for the set, in the same transaction', async () => {
    const { handler, tx, courses } = setup();
    await handler.save(task, validAssessmentResult(TITLES), tx);
    expect(courses.finishDraft).toHaveBeenCalledWith(tx, 'W-secret', 'C-secret');
  });

  it('does not finish the draft when the set is refused or clashes', async () => {
    const bad = setup();
    const invalid = validAssessmentResult(TITLES);
    invalid.questions[0]!.topic = 'Nope';
    await expect(bad.handler.save(task, invalid, bad.tx)).rejects.toBeInstanceOf(AiTaskRejection);
    const clash = setup(undefined, 0);
    await expect(clash.handler.save(task, validAssessmentResult(TITLES), clash.tx)).rejects.toBeInstanceOf(AiTaskRejection);
    expect(bad.courses.finishDraft).not.toHaveBeenCalled();
    expect(clash.courses.finishDraft).not.toHaveBeenCalled();
  });

  it('rejects an invalid set so the agent can fix it, and stores nothing', async () => {
    const { handler, tx, txMock } = setup();
    const bad = validAssessmentResult(TITLES);
    bad.questions[0]!.topic = 'Nope';
    await expect(handler.save(task, bad, tx)).rejects.toMatchObject({ code: 'validation_failed', fatal: false });
    expect(txMock.course.updateMany).not.toHaveBeenCalled();
  });

  it('a clash with another save is a fatal rejection', async () => {
    const { handler, tx } = setup(undefined, 0);
    await expect(handler.save(task, validAssessmentResult(TITLES), tx)).rejects.toMatchObject({ code: 'target_not_ready', fatal: true });
  });

  it('refuses a course that is missing, already has its set, or has no module (fatal)', async () => {
    for (const course of [null, { id: 'C', workspaceId: 'W', title: 't', finalAssessment: [], modules: [{ title: 'a', lessons: [] }] }, { id: 'C', workspaceId: 'W', title: 't', finalAssessment: null, modules: [] }]) {
      const { handler, tx } = setup(course);
      await expect(handler.getContext(task, tx)).rejects.toBeInstanceOf(AiTaskRejection);
      await expect(handler.save(task, validAssessmentResult(TITLES), tx)).rejects.toMatchObject({ fatal: true });
    }
  });

  it('after the commit it gives the assessment to the learners who were waiting', async () => {
    const { handler, assessments } = setup();
    await handler.afterCommit(task);
    expect(assessments.createForWaitingLearners).toHaveBeenCalledWith('W-secret', 'C-secret');
  });
});
