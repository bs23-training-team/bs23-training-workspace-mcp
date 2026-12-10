import { ConflictException, NotFoundException } from '@nestjs/common';
import type { AiAssessmentQuestion, AiAssessmentSetup, AssignFinalAssessmentRequest } from '@bs23/contracts';
import { vi } from 'vitest';
import { FinalAssessmentService } from './final-assessment.service.js';

const setup: AiAssessmentSetup = {
  candidate: { fullName: 'Rafi', employeeId: 'BS23001', totalExperience: 'In training' },
  topics: ['Git'],
  depth: 'INTERMEDIATE',
  durationMin: 30,
  topicExperience: 'tasks',
  types: ['AUTO'],
};
const questions: AiAssessmentQuestion[] = [
  { id: 1, type: 'MCQ', topic: 'Git', text: 'Rebase?', options: ['a', 'b', 'c', 'd'], correctOption: 2, expectedPoints: [] },
  { id: 2, type: 'THEORY', topic: 'Git', text: 'Explain merge.', options: [], correctOption: null, expectedPoints: ['two parents'] },
];
const user = { userId: 'BS23001', workspaceId: 'ws-1' };
const pm = { pmId: 'PM001', workspaceId: 'ws-1' };

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'fa-1', workspaceId: 'ws-1', userId: 'BS23001', createdById: 'PM001', period: 'WEEKLY',
    periodStart: new Date('2026-11-28'), periodEnd: new Date('2026-12-04'), assessmentDate: new Date('2026-12-04'),
    durationMin: 30, setup, questions, answers: [], status: 'ASSIGNED', startedAt: null, submittedAt: null, submitReason: null,
    report: null, createdAt: new Date('2026-12-04T08:00:00Z'), updatedAt: new Date(), user: { name: 'Rafi' }, ...over,
  };
}

describe('FinalAssessmentService', () => {
  const prisma = {
    user: { findFirst: vi.fn() },
    finalAssessment: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    finalAssessmentEvent: { findMany: vi.fn(), count: vi.fn(), createMany: vi.fn(), groupBy: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    notification: {},
  };
  const notifications = { notifyUser: vi.fn(), notifyAllPms: vi.fn() };
  const ai = { createReport: vi.fn() };
  const service = new FinalAssessmentService(prisma as never, notifications as never, ai as never);

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
    prisma.finalAssessment.findMany.mockResolvedValue([]);
    prisma.finalAssessmentEvent.findMany.mockResolvedValue([]);
  });

  describe('recordEvent limit', () => {
    it('refuses the 901st event of one user within a minute, and counts each user on their own', async () => {
      const limited = new FinalAssessmentService(prisma as never, notifications as never, ai as never);
      prisma.finalAssessment.findFirst.mockResolvedValue(null); // every call that passes the limit then stops at "not found"
      const send = (userId: string) => limited.recordEvent({ userId, workspaceId: 'ws-1' }, 'fa-1', { eventId: 'e', rule: 'AWAY' });
      for (let i = 0; i < 900; i++) await expect(send('BS23001')).rejects.toBeInstanceOf(NotFoundException);
      await expect(send('BS23001')).rejects.toMatchObject({ status: 429 });
      await expect(send('BS23002')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('assign', () => {
    const input: AssignFinalAssessmentRequest = { userId: 'BS23001', period: 'WEEKLY', periodStart: '2026-11-28', periodEnd: '2026-12-04', assessmentDate: '2026-12-04', setup, questions };

    it("is not found for a user outside the PM's workspace: the lookup is limited to the workspace", async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.assign({ pmId: 'PM002', workspaceId: 'ws-1' }, input)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: 'ws-1', userId: 'BS23001' } }));
      expect(prisma.finalAssessment.create).not.toHaveBeenCalled();
    });

    it('is not found for a user outside the workspace or archived', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.assign(pm, input)).rejects.toBeInstanceOf(NotFoundException);
      prisma.user.findFirst.mockResolvedValue({ userId: 'BS23001', name: 'Rafi', archivedAt: new Date() });
      await expect(service.assign(pm, input)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses a second open assessment for the same user', async () => {
      prisma.user.findFirst.mockResolvedValue({ userId: 'BS23001', name: 'Rafi', archivedAt: null });
      prisma.finalAssessment.findFirst.mockResolvedValue({ id: 'open' });
      await expect(service.assign(pm, input)).rejects.toBeInstanceOf(ConflictException);
    });

    it('saves it for the user, from the PM in the token, and sends the user a notice', async () => {
      prisma.user.findFirst.mockResolvedValue({ userId: 'BS23001', name: 'Rafi', archivedAt: null });
      prisma.finalAssessment.findFirst.mockResolvedValue(null);
      prisma.finalAssessment.create.mockResolvedValue(row());
      const item = await service.assign(pm, input);
      expect(prisma.finalAssessment.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ workspaceId: 'ws-1', userId: 'BS23001', createdById: 'PM001', durationMin: 30 }) }));
      expect(notifications.notifyUser).toHaveBeenCalledWith(prisma, expect.objectContaining({ userId: 'BS23001', category: 'Progress Check assigned', link: '/trainee/final-assessment' }));
      expect(item).toMatchObject({ status: 'ASSIGNED', questionCount: 2, score: null });
    });
  });

  describe('the user side', () => {
    it("reads only the user's own assessment (another user's is not found)", async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(null);
      await expect(service.getMine(user, 'fa-1')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.finalAssessment.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'fa-1', userId: 'BS23001', workspaceId: 'ws-1' } }));
    });

    it('shows no question before it starts', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row());
      const view = await service.getMine(user, 'fa-1');
      expect(view).toMatchObject({ status: 'ASSIGNED', questions: [], remainingMs: null });
    });

    it('starts the clock when the user presses Start, once', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
      const view = await service.start(user, 'fa-1');
      expect(prisma.finalAssessment.updateMany).toHaveBeenCalledWith({ where: { id: 'fa-1', userId: 'BS23001', status: 'ASSIGNED' }, data: expect.objectContaining({ status: 'IN_PROGRESS', startedAt: expect.any(Date) }) });
      expect(view.questions).toHaveLength(2);
      expect(view.remainingMs).toBeGreaterThan(29 * 60_000);

      prisma.finalAssessment.updateMany.mockClear();
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
      await service.start(user, 'fa-1');
      expect(prisma.finalAssessment.updateMany).not.toHaveBeenCalled();
    });

    it('never sends the right option or the expected points to the user', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
      const view = await service.getMine(user, 'fa-1');
      expect(JSON.stringify(view)).not.toContain('correctOption');
      expect(JSON.stringify(view)).not.toContain('expectedPoints');
      expect(view.questions[0]).toEqual({ id: 1, type: 'MCQ', topic: 'Git', text: 'Rebase?', options: ['a', 'b', 'c', 'd'] });
    });

    it('saves answers, newest per question, while in progress', async () => {
      const saved = [{ questionId: 2, answer: 'old', selectedOption: null, secondsTaken: 5 }];
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date(), answers: saved }));
      prisma.finalAssessment.findUnique.mockResolvedValue({ status: 'IN_PROGRESS', answers: saved });
      await service.saveAnswers(user, 'fa-1', { answers: [{ questionId: 1, answer: '', selectedOption: 2, secondsTaken: 10 }, { questionId: 2, answer: 'new', selectedOption: null, secondsTaken: 40 }] });
      expect(prisma.$queryRaw).toHaveBeenCalled(); // the row is locked while merging
      const data = prisma.finalAssessment.update.mock.calls[0]?.[0] as { data: { answers: { questionId: number; answer: string }[] } };
      expect(data.data.answers.map((a) => [a.questionId, a.answer])).toEqual([[2, 'new'], [1, '']]);
    });

    it('hands in an overdue assessment on the next request and refuses the late save', async () => {
      const overdue = row({ status: 'IN_PROGRESS', startedAt: new Date(Date.now() - 31 * 60_000) });
      prisma.finalAssessment.findFirst.mockResolvedValue(overdue);
      prisma.finalAssessment.updateMany.mockResolvedValue({ count: 1 });
      prisma.finalAssessment.findUniqueOrThrow.mockResolvedValue(row({ status: 'SUBMITTED', submitReason: 'TIME_UP', startedAt: overdue.startedAt }));
      ai.createReport.mockResolvedValue({ score: 50, verdict: 'NEED_IMPROVEMENT', aiUse: { likelihood: 'LOW' } });
      await expect(service.saveAnswers(user, 'fa-1', { answers: [] })).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.finalAssessment.updateMany).toHaveBeenCalledWith({ where: { id: 'fa-1', status: 'IN_PROGRESS' }, data: expect.objectContaining({ status: 'SUBMITTED', submitReason: 'TIME_UP' }) });
      expect(notifications.notifyAllPms).toHaveBeenCalledWith(prisma, expect.objectContaining({ workspaceId: 'ws-1', category: 'Progress Check submitted' }));
    });

    it('records an event once and ignores one for an unknown question', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
      prisma.finalAssessmentEvent.count.mockResolvedValue(0);
      await service.recordEvent(user, 'fa-1', { eventId: 'e-1', rule: 'ANSWER_PASTE', questionId: 2 });
      expect(prisma.finalAssessmentEvent.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true, data: [expect.objectContaining({ eventId: 'e-1', rule: 'ANSWER_PASTE', questionId: 2, userId: 'BS23001' })] }));
      prisma.finalAssessmentEvent.createMany.mockClear();
      await service.recordEvent(user, 'fa-1', { eventId: 'e-2', rule: 'ANSWER_PASTE', questionId: 99 });
      expect(prisma.finalAssessmentEvent.createMany).not.toHaveBeenCalled();
    });

    it('stops recording after 200 events and refuses an unknown rule', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
      prisma.finalAssessmentEvent.count.mockResolvedValue(200);
      await service.recordEvent(user, 'fa-1', { eventId: 'e-3', rule: 'AWAY' });
      expect(prisma.finalAssessmentEvent.createMany).not.toHaveBeenCalled();
      await expect(service.recordEvent(user, 'fa-1', { eventId: 'e-4', rule: 'SCREENSHOT' })).rejects.toThrow();
    });

    it('on submit grades with the paste, copy and away counts and tells the PM', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date(), answers: [{ questionId: 2, answer: 'text', selectedOption: null, secondsTaken: 20 }] }));
      prisma.finalAssessment.updateMany.mockResolvedValue({ count: 1 });
      prisma.finalAssessment.findUniqueOrThrow.mockResolvedValue(row({ status: 'SUBMITTED', startedAt: new Date() }));
      prisma.finalAssessmentEvent.findMany.mockResolvedValue([
        { rule: 'ANSWER_PASTE', questionId: 2 }, { rule: 'QUESTION_COPY', questionId: 2 }, { rule: 'AWAY', questionId: 2 }, { rule: 'AWAY', questionId: null },
      ]);
      ai.createReport.mockResolvedValue({ score: 80, verdict: 'READY_FOR_INDUSTRY', aiUse: { likelihood: 'MEDIUM' } });
      await service.submit(user, 'fa-1');
      const [request, awayOutside] = ai.createReport.mock.calls[0] as [{ answers: { questionId: number; pasteCount: number; questionCopyCount: number; tabLeaveCount: number }[] }, number];
      expect(request.answers.find((a) => a.questionId === 2)).toMatchObject({ pasteCount: 1, questionCopyCount: 1, tabLeaveCount: 1 });
      expect(awayOutside).toBe(1);
      expect(prisma.finalAssessment.update).toHaveBeenCalledWith(expect.objectContaining({ data: { report: expect.objectContaining({ score: 80 }) } }));
      expect(notifications.notifyAllPms).toHaveBeenCalledTimes(1);
    });

    it('keeps the answers handed in when the AI cannot grade, so the PM can ask again', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
      prisma.finalAssessment.updateMany.mockResolvedValue({ count: 1 });
      prisma.finalAssessment.findUniqueOrThrow.mockResolvedValue(row({ status: 'SUBMITTED', startedAt: new Date() }));
      ai.createReport.mockRejectedValue(new Error('AI down'));
      await service.submit(user, 'fa-1');
      expect(prisma.finalAssessment.update).not.toHaveBeenCalled();
      expect(notifications.notifyAllPms).toHaveBeenCalledTimes(1);
    });
  });

  describe('the PM side', () => {
    it('lists with the proctoring counts', async () => {
      prisma.finalAssessment.findMany.mockResolvedValue([row({ id: 'fa-1', status: 'SUBMITTED', report: { score: 47, verdict: 'NEED_IMPROVEMENT', aiUse: { likelihood: 'MEDIUM' } } })]);
      prisma.finalAssessmentEvent.groupBy.mockResolvedValue([{ assessmentId: 'fa-1', rule: 'ANSWER_PASTE', _count: { _all: 2 } }, { assessmentId: 'fa-1', rule: 'AWAY', _count: { _all: 3 } }]);
      const [item] = await service.list(pm);
      expect(prisma.finalAssessment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: 'ws-1' } }));
      expect(item).toMatchObject({ score: 47, verdict: 'NEED_IMPROVEMENT', aiUseLikelihood: 'MEDIUM', eventSummary: { away: 3, questionCopy: 0, answerPaste: 2 } });
    });

    it('shows the report and every event of an assessment of the workspace', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'SUBMITTED', submitReason: 'MANUAL', report: { score: 47, verdict: 'NEED_IMPROVEMENT', aiUse: { likelihood: 'LOW' } } }));
      prisma.finalAssessmentEvent.findMany.mockResolvedValue([{ rule: 'QUESTION_COPY', questionId: 1, occurredAt: new Date('2026-12-04T09:00:00Z') }]);
      const detail = await service.detail(pm, 'fa-1');
      expect(prisma.finalAssessment.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'fa-1', workspaceId: 'ws-1' } }));
      expect(detail.events).toEqual([{ rule: 'QUESTION_COPY', questionId: 1, occurredAt: '2026-12-04T09:00:00.000Z' }]);
      expect(detail.eventSummary.questionCopy).toBe(1);
      expect(detail.report?.score).toBe(47);
    });

    it("cannot read, regrade, close or take back an assessment of another workspace", async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(null);
      const other = { pmId: 'PM900', workspaceId: 'ws-9' };
      await expect(service.detail(other, 'fa-1')).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.regrade(other, 'fa-1')).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.close(other, 'fa-1')).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.cancel(other, 'fa-1')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.finalAssessment.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'fa-1', workspaceId: 'ws-9' } }));
      expect(prisma.finalAssessment.deleteMany).not.toHaveBeenCalled();
      expect(ai.createReport).not.toHaveBeenCalled();
    });

    it('reading never hands in or grades: an overdue one only shows that the time is over', async () => {
      const overdue = row({ status: 'IN_PROGRESS', startedAt: new Date(Date.now() - 31 * 60_000) });
      prisma.finalAssessment.findMany.mockResolvedValue([overdue]);
      prisma.finalAssessment.findFirst.mockResolvedValue(overdue);
      const [item] = await service.list(pm);
      expect(item).toMatchObject({ status: 'IN_PROGRESS', timeOver: true });
      await service.detail(pm, 'fa-1');
      const mine = await service.getMine(user, 'fa-1');
      await service.listMine(user);
      expect(mine).toMatchObject({ remainingMs: 0, questions: [], answers: [] });
      expect(prisma.finalAssessment.updateMany).not.toHaveBeenCalled();
      expect(ai.createReport).not.toHaveBeenCalled();
      expect(notifications.notifyAllPms).not.toHaveBeenCalled();
    });

    it('lets the PM close an overdue assessment (a POST), and refuses one whose time is not over', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
      await expect(service.close(pm, 'fa-1')).rejects.toBeInstanceOf(ConflictException);
      const overdue = row({ status: 'IN_PROGRESS', startedAt: new Date(Date.now() - 31 * 60_000) });
      prisma.finalAssessment.findFirst.mockResolvedValue(overdue);
      prisma.finalAssessment.updateMany.mockResolvedValue({ count: 1 });
      prisma.finalAssessment.findUniqueOrThrow.mockResolvedValue(row({ status: 'SUBMITTED', submitReason: 'TIME_UP', startedAt: overdue.startedAt }));
      ai.createReport.mockResolvedValue({ score: 50, verdict: 'NEED_IMPROVEMENT', aiUse: { likelihood: 'LOW' } });
      await service.close(pm, 'fa-1');
      expect(prisma.finalAssessment.updateMany).toHaveBeenCalledWith({ where: { id: 'fa-1', status: 'IN_PROGRESS' }, data: expect.objectContaining({ status: 'SUBMITTED', submitReason: 'TIME_UP' }) });
      expect(notifications.notifyAllPms).toHaveBeenCalled();
    });

    it('takes back only an assessment that was not started', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
      await expect(service.cancel(pm, 'fa-1')).rejects.toBeInstanceOf(ConflictException);
      prisma.finalAssessment.findFirst.mockResolvedValue(row());
      await service.cancel(pm, 'fa-1');
      expect(prisma.finalAssessment.deleteMany).toHaveBeenCalledWith({ where: { id: 'fa-1', status: 'ASSIGNED' } });
    });
  });
});
