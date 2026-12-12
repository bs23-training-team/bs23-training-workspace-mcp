import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { AiAssessmentAnswer, AiAssessmentQuestion, AiAssessmentSetup, AiAssessmentStart } from '@bs23/contracts';
import { vi } from 'vitest';
import { AiAssessmentService, questionCount } from './ai-assessment.service.js';
import { buildReport, writtenItems } from './ai-assessment-report.js';
import { REPORT_FIXTURE } from './ai-assessment-report.fixture.js';
import { combineLikelihood, measureAiUse } from './ai-use-signals.js';
import { validateReportRequest, validateStart } from './ai-assessment.validation.js';

const setup: AiAssessmentSetup = {
  candidate: { fullName: 'Rafi', employeeId: 'BS23001', totalExperience: 'In training since 2026-10-01' },
  topics: ['Git basics', 'Sprint work'],
  depth: 'INTERMEDIATE',
  durationMin: 30,
  topicExperience: 'Sprint tasks in the period:\n- Fix login (done)',
  types: ['AUTO'],
};
const questions: AiAssessmentQuestion[] = [
  { id: 1, type: 'MCQ', topic: 'Git basics', text: 'What does rebase do?', options: ['Replays commits on a new base', 'Deletes a branch', 'Pushes to remote', 'Squashes the stash'], correctOption: 0, expectedPoints: [] },
  { id: 2, type: 'THEORY', topic: 'Sprint work', text: 'The login fix broke sessions. What now?', options: [], correctOption: null, expectedPoints: ['rollback'] },
  { id: 3, type: 'PSEUDOCODE', topic: 'Sprint work', text: 'Write the steps to retry a failed login call.', options: [], correctOption: null, expectedPoints: ['retry limit', 'backoff'] },
];

describe('questionCount', () => {
  it('grows with the work done, and a monthly assessment is longer than a weekly one', () => {
    expect(questionCount('WEEKLY', 0)).toBe(3);
    expect(questionCount('WEEKLY', 6)).toBe(5);
    expect(questionCount('WEEKLY', 100)).toBe(8);
    expect(questionCount('MONTHLY', 0)).toBe(6);
    expect(questionCount('MONTHLY', 12)).toBe(10);
    expect(questionCount('MONTHLY', 100)).toBe(15);
  });
});

describe('measureAiUse', () => {
  const answer = (over: Partial<AiAssessmentAnswer>): AiAssessmentAnswer => ({
    questionId: 1, answer: 'short', selectedOption: null, secondsTaken: 60, pasteCount: 0, tabLeaveCount: 0, ...over,
  });

  it('reports nothing for a normal typed answer', () => {
    expect(measureAiUse(questions, [answer({ answer: 'x'.repeat(300), secondsTaken: 120 })])).toEqual({ signals: [], points: 0 });
  });

  it('flags a long answer that arrived faster than typing, a paste and leaving the page', () => {
    const r = measureAiUse(questions, [answer({ answer: 'x'.repeat(600), secondsTaken: 20, pasteCount: 1, tabLeaveCount: 2 })]);
    expect(r.signals.map((s) => s.source)).toEqual(['measured', 'measured', 'measured']);
    expect(r.points).toBe(55);
  });

  it('does not judge speed on a short answer', () => {
    expect(measureAiUse(questions, [answer({ answer: 'yes', secondsTaken: 1 })]).signals).toHaveLength(0);
  });
});

describe('combineLikelihood', () => {
  it('takes the higher of the measured and the model reading', () => {
    expect(combineLikelihood(0, 'LOW')).toBe('LOW');
    expect(combineLikelihood(0, 'HIGH')).toBe('HIGH');
    expect(combineLikelihood(60, 'LOW')).toBe('HIGH');
    expect(combineLikelihood(25, 'LOW')).toBe('MEDIUM');
  });
});

describe('validation', () => {
  it('needs a user and a weekly or monthly period', () => {
    expect(validateStart({ userId: 'BS23001', period: 'WEEKLY', depth: 'DEEP', durationMin: 30, types: ['MCQ'] }).period).toBe('WEEKLY');
    expect(() => validateStart({ userId: 'BS23001', period: 'DAILY', depth: 'DEEP', durationMin: 30 })).toThrow(BadRequestException);
    expect(() => validateStart({ period: 'WEEKLY', depth: 'DEEP', durationMin: 30 })).toThrow(BadRequestException);
    expect(() => validateStart({ userId: 'u', period: 'WEEKLY', depth: 'EASY', durationMin: 30 })).toThrow(BadRequestException);
  });

  it('rejects an answer for an unknown question', () => {
    expect(() =>
      validateReportRequest({
        setup, assessmentDate: '2026-12-04', questions,
        answers: [{ questionId: 99, answer: 'a', selectedOption: null, secondsTaken: 1, pasteCount: 0, tabLeaveCount: 0 }],
      }),
    ).toThrow(BadRequestException);
  });
});

describe('AiAssessmentService', () => {
  const pm = { pmId: 'PM001', workspaceId: 'ws-1' };
  const start: AiAssessmentStart = { userId: 'BS23001', period: 'WEEKLY', depth: 'DEEP', durationMin: 30, types: ['MCQ'], instruction: 'Focus on rebase.' };
  const work = { periodStart: '2026-11-28', periodEnd: '2026-12-04', taskCount: 3, courseCount: 1, setup: { candidate: setup.candidate, topics: setup.topics, topicExperience: setup.topicExperience } };
  const evidence = { readWork: vi.fn() };
  const aiTasks = { enqueue: vi.fn() };
  const prisma = {
    aiQuestionDraft: { create: vi.fn(), findFirst: vi.fn() },
    aiTask: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  };
  const make = () => new AiAssessmentService(prisma as never, evidence as never, aiTasks as never);

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
    prisma.aiQuestionDraft.create.mockResolvedValue({ id: 'D1' });
    evidence.readWork.mockResolvedValue(work);
  });

  it('saves the request as a WRITING draft and queues the task in the same transaction, with no AI call', async () => {
    const r = await make().createDraft(pm, start);
    expect(r).toEqual({ draftId: 'D1', status: 'WRITING' });
    expect(evidence.readWork).toHaveBeenCalledWith(pm, 'BS23001', 'WEEKLY', expect.any(Date));
    const data = prisma.aiQuestionDraft.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ workspaceId: 'ws-1', requestedByPmId: 'PM001', userId: 'BS23001', period: 'WEEKLY', depth: 'DEEP', count: 4, taskCount: 3, courseCount: 1, instruction: 'Focus on rebase.' });
    expect(data.setup).toMatchObject({ depth: 'DEEP', types: ['MCQ'], topics: setup.topics });
    expect(aiTasks.enqueue).toHaveBeenCalledWith('ws-1', 'PROGRESS_QUESTIONS', 'D1', prisma, 'PM001');
  });

  it('refuses the sixth request of one PM within a minute, and counts each PM on their own', async () => {
    const limited = make();
    for (let i = 0; i < 5; i++) await limited.createDraft(pm, start);
    await expect(limited.createDraft(pm, start)).rejects.toMatchObject({ status: 429 });
    await expect(limited.createDraft({ pmId: 'PM002', workspaceId: 'ws-1' }, start)).resolves.toMatchObject({ status: 'WRITING' });
  });

  it('reads a draft of the PM workspace only', async () => {
    prisma.aiQuestionDraft.findFirst.mockResolvedValue(null);
    await expect(make().getDraft({ pmId: 'PM9', workspaceId: 'ws-9' }, 'D1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.aiQuestionDraft.findFirst).toHaveBeenCalledWith({ where: { id: 'D1', workspaceId: 'ws-9' }, include: { user: { select: { name: true } } } });
  });

  it('returns the questions in the review shape when READY, with the duration the agent summed', async () => {
    prisma.aiQuestionDraft.findFirst.mockResolvedValue({
      id: 'D1', status: 'READY', questions, durationMin: 12, userId: 'BS23001', period: 'WEEKLY', user: { name: 'Rafi' }, setup: { ...setup, durationMin: 20 },
      assessmentDate: new Date('2026-12-04'), periodStart: new Date('2026-11-28'), periodEnd: new Date('2026-12-04'), taskCount: 3, courseCount: 1,
    });
    const r = await make().getDraft(pm, 'D1');
    expect(r).toMatchObject({ draftId: 'D1', status: 'READY', taskState: 'DONE', userId: 'BS23001', userName: 'Rafi', period: 'WEEKLY', assessmentDate: '2026-12-04', periodStart: '2026-11-28', taskCount: 3, courseCount: 1 });
    expect(r).toMatchObject({ setup: { durationMin: 12 }, questions });
  });

  it.each([
    ['an open task', { id: 't' }, null, 'WRITING'],
    ['a FAILED latest task', null, { status: 'FAILED' }, 'WAITING_FOR_PM'],
    ['a CANCELLED latest task', null, { status: 'CANCELLED' }, 'WAITING_FOR_PM'],
    ['no task yet', null, null, 'WRITING'],
  ])('shows a WRITING draft with %s as %s', async (_name, open, latest, state) => {
    prisma.aiQuestionDraft.findFirst.mockResolvedValue({ id: 'D1', status: 'WRITING' });
    prisma.aiTask.findFirst.mockImplementation(async ({ where }: { where: { status?: unknown } }) => (where.status ? open : latest));
    expect(await make().getDraft(pm, 'D1')).toEqual({ draftId: 'D1', status: 'WRITING', taskState: state });
  });

  it('says USED without questions for a draft that was assigned', async () => {
    prisma.aiQuestionDraft.findFirst.mockResolvedValue({ id: 'D1', status: 'USED' });
    expect(await make().getDraft(pm, 'D1')).toEqual({ draftId: 'D1', status: 'USED', taskState: 'DONE' });
  });
});

describe('buildReport', () => {
  const { setup: fixtureSetup, questions: fixtureQuestions, answers: fixtureAnswers, outputs, reports } = REPORT_FIXTURE;
  const input = { setup: fixtureSetup, assessmentDate: '2026-12-04', questions: fixtureQuestions, answers: fixtureAnswers };

  it.each(['full', 'empty', 'partial'] as const)(
    'gives the same report as the OpenRouter based createReport did for the %s model output',
    (name) => {
      expect(buildReport(input, outputs[name], 2)).toEqual(reports[name]);
    },
  );

  it('marks a multiple choice itself and decides the verdict from the average', () => {
    const r = buildReport(
      {
        setup, assessmentDate: '2026-12-04', questions,
        answers: [
          { questionId: 1, answer: '', selectedOption: 0, secondsTaken: 20, pasteCount: 0, tabLeaveCount: 0 },
          { questionId: 2, answer: 'Roll back the change and check sessions.', selectedOption: null, secondsTaken: 90, pasteCount: 0, tabLeaveCount: 0 },
          { questionId: 3, answer: 'call; if fail call again', selectedOption: null, secondsTaken: 60, pasteCount: 0, tabLeaveCount: 0 },
        ],
      },
      {
        answers: [{ questionId: 2, score: 80, comment: 'Clear' }, { questionId: 3, score: 40, comment: 'No retry limit' }],
        summary: 'ok',
        gaps: [{ topic: 'Sprint work', gap: 'no rollback plan', severity: 'HIGH' }],
        lessonPlan: [{ step: 1, focus: 'Rollback', activities: ['Practise'], duration: '1 week' }],
        aiUse: { likelihood: 'LOW', signals: [] },
      },
    );
    expect(r.transcript.map((t) => [t.questionId, t.score, t.comment])).toEqual([[1, 100, 'Correct.'], [2, 80, 'Clear'], [3, 40, 'No retry limit']]);
    expect(r.transcript[0]?.answer).toBe('Replays commits on a new base');
    expect(r.score).toBe(73);
    expect(r.verdict).toBe('READY_FOR_INDUSTRY');
    expect(r.gaps[0]?.severity).toBe('HIGH');
    expect(r.aiUse.disclaimer).toContain('not proof');
  });

  it('scores a wrong or missing option 0 and says what was right; an empty written answer is 0', () => {
    const r = buildReport(
      { setup, assessmentDate: '2026-12-04', questions, answers: [{ questionId: 1, answer: '', selectedOption: 2, secondsTaken: 10, pasteCount: 0, tabLeaveCount: 0 }] },
      { answers: [{ questionId: 2, score: 99, comment: 'ignored for an empty answer' }] },
    );
    expect(r.transcript[0]).toMatchObject({ score: 0, comment: 'Wrong. The right answer: Replays commits on a new base' });
    expect(r.transcript[1]).toMatchObject({ score: 0, comment: 'No answer given.' });
    expect(r.verdict).toBe('NEED_IMPROVEMENT');
  });

  it('a paste raises the AI-use likelihood even when the model says LOW', () => {
    const r = buildReport(
      {
        setup, assessmentDate: '2026-12-04', questions,
        answers: [
          { questionId: 2, answer: 'a', selectedOption: null, secondsTaken: 5, pasteCount: 3, tabLeaveCount: 0 },
          { questionId: 3, answer: 'b', selectedOption: null, secondsTaken: 5, pasteCount: 0, tabLeaveCount: 0 },
        ],
      },
      { answers: [{ questionId: 2, score: 80, comment: '' }, { questionId: 3, score: 70, comment: '' }], aiUse: { likelihood: 'LOW', signals: [] } },
    );
    expect(r.aiUse.likelihood).toBe('MEDIUM');
    expect(r.aiUse.signals.some((s) => s.source === 'measured')).toBe(true);
  });
});

describe('writtenItems', () => {
  it('lists only the written questions, with the answer given and nothing about the person', () => {
    const items = writtenItems({
      questions,
      answers: [{ questionId: 2, answer: 'my answer', selectedOption: null, secondsTaken: 9, pasteCount: 0, tabLeaveCount: 0 }],
    });
    expect(items).toEqual([
      { questionId: 2, type: 'THEORY', topic: 'Sprint work', question: 'The login fix broke sessions. What now?', expectedPoints: ['rollback'], answer: 'my answer' },
      { questionId: 3, type: 'PSEUDOCODE', topic: 'Sprint work', question: 'Write the steps to retry a failed login call.', expectedPoints: ['retry limit', 'backoff'], answer: '' },
    ]);
  });
});
