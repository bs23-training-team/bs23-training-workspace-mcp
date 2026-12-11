import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { AiAssessmentAnswer, AiAssessmentQuestion, AiAssessmentSetup } from '@bs23/contracts';
import { vi } from 'vitest';
import { AiAssessmentService, questionCount } from './ai-assessment.service.js';
import { buildReport, writtenItems } from './ai-assessment-report.js';
import { REPORT_FIXTURE } from './ai-assessment-report.fixture.js';
import { combineLikelihood, measureAiUse } from './ai-use-signals.js';
import { validateReportRequest, validateStart } from './ai-assessment.validation.js';

const openRouterJson = vi.fn();
vi.mock('../assessment/openrouter.js', () => ({ openRouterJson: (...args: unknown[]) => openRouterJson(...args) }));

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
  const config = { get: vi.fn() };
  const evidence = { readWork: vi.fn() };
  const service = new AiAssessmentService(config as never, evidence as never);

  beforeEach(() => {
    vi.clearAllMocks();
    config.get.mockImplementation((k: string) => (k === 'OPENROUTER_API_KEY' ? 'test-key' : undefined));
  });

  it('needs the AI key', async () => {
    config.get.mockReturnValue(undefined);
    await expect(service.createQuestionsForUser({ pmId: 'PM001', workspaceId: 'ws-1' }, { userId: 'u', period: 'WEEKLY', depth: 'DEEP', durationMin: 30, types: ['AUTO'] })).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('refuses the sixth question-set request of one PM within a minute, and counts each PM on their own', async () => {
    const limited = new AiAssessmentService(config as never, evidence as never);
    evidence.readWork.mockRejectedValue(new Error('stop after the limit check'));
    const ask = (pmId: string) => limited.createQuestionsForUser({ pmId, workspaceId: 'ws-1' }, { userId: 'u', period: 'WEEKLY', depth: 'DEEP', durationMin: 30, types: ['AUTO'] });
    for (let i = 0; i < 5; i++) await expect(ask('PM001')).rejects.toThrow('stop after the limit check');
    await expect(ask('PM001')).rejects.toMatchObject({ status: 429 });
    await expect(ask('PM002')).rejects.toThrow('stop after the limit check');
  });

  it('reads the user work of the period, numbers the questions and drops a broken multiple choice', async () => {
    evidence.readWork.mockResolvedValue({ periodStart: '2026-11-28', periodEnd: '2026-12-04', taskCount: 3, courseCount: 1, setup: { candidate: setup.candidate, topics: setup.topics, topicExperience: setup.topicExperience } });
    openRouterJson.mockResolvedValueOnce({
      questions: [
        { type: 'MCQ', topic: 'git basics', text: 'What does rebase do?', options: ['a', 'b', 'c', 'd'], correctOption: 0, expectedPoints: [] },
        { type: 'MCQ', topic: 'git basics', text: 'Only two options', options: ['a', 'b'], correctOption: 0 },
        { type: 'MCQ', topic: 'git basics', text: 'Right option outside', options: ['a', 'b', 'c', 'd'], correctOption: 7 },
        { type: 'PSEUDOCODE', topic: 'Sprint work', text: 'Write the retry steps.', expectedPoints: ['limit'] },
        { type: 'NOT_A_TYPE', topic: 'x', text: 'dropped', expectedPoints: [] },
      ],
    });
    openRouterJson.mockResolvedValue({ questions: [] }); // the asks for the missing questions find nothing more
    const r = await service.createQuestionsForUser({ pmId: 'PM001', workspaceId: 'ws-1' }, { userId: 'BS23001', period: 'WEEKLY', depth: 'DEEP', durationMin: 30, types: ['AUTO'] });
    expect(evidence.readWork).toHaveBeenCalledWith({ pmId: 'PM001', workspaceId: 'ws-1' }, 'BS23001', 'WEEKLY', expect.any(Date));
    expect(r.questions.map((q) => [q.id, q.type, q.topic, q.correctOption])).toEqual([[1, 'MCQ', 'Git basics', 0], [2, 'PSEUDOCODE', 'Sprint work', null]]);
    expect(r.taskCount).toBe(3);
    expect(r.setup.depth).toBe('DEEP');
  });

  it('asks again when the first reply is unreadable', async () => {
    evidence.readWork.mockResolvedValue({ periodStart: '2026-11-28', periodEnd: '2026-12-04', taskCount: 0, courseCount: 0, setup: { candidate: setup.candidate, topics: setup.topics, topicExperience: setup.topicExperience } });
    openRouterJson.mockRejectedValueOnce(new Error('bad json')).mockResolvedValue({
      questions: [{ type: 'MCQ', topic: 'Git basics', text: 'Q?', options: ['a', 'b', 'c', 'd'], correctOption: 1 }],
    });
    const r = await service.createQuestionsForUser({ pmId: 'PM001', workspaceId: 'ws-1' }, { userId: 'BS23001', period: 'WEEKLY', depth: 'DEEP', durationMin: 5, types: ['MCQ'] });
    expect(r.questions).toHaveLength(2); // three asks at most: the first failed, the next two gave one each
    expect(r.questions.map((q) => q.id)).toEqual([1, 2]);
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
