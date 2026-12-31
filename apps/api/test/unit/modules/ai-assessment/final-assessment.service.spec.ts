import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import type { AiAssessmentQuestion, AiAssessmentSetup, AssignFinalAssessmentRequest } from '@bs23/contracts';
import { vi } from 'vitest';
import { FinalAssessmentService } from '../../../../src/modules/ai-assessment/final-assessment.service.js';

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
    id: 'fa-1', workspaceId: 'ws-1', userId: 'BS23001', createdById: 'PM001', period: 'WEEKLY', courseId: null, course: null,
    periodStart: new Date('2026-11-28'), periodEnd: new Date('2026-12-04'), assessmentDate: new Date('2026-12-04'),
    durationMin: 30, setup, questions, answers: [], status: 'ASSIGNED', startedAt: null, submittedAt: null, submitReason: null,
    report: null, createdAt: new Date('2026-12-04T08:00:00Z'), updatedAt: new Date(), user: { name: 'Rafi' }, ...over,
  };
}

describe('FinalAssessmentService', () => {
  const prisma = {
    user: { findFirst: vi.fn() },
    courseAssignment: { findFirst: vi.fn(), findMany: vi.fn() },
    finalAssessment: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    finalAssessmentEvent: { findMany: vi.fn(), count: vi.fn(), createMany: vi.fn(), groupBy: vi.fn() },
    aiTask: { findMany: vi.fn(), findFirst: vi.fn() },
    aiTaskEvent: { create: vi.fn() },
    aiQuestionDraft: { updateMany: vi.fn(), findFirst: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    notification: {},
  };
  const notifications = { notifyUser: vi.fn(), notifyAllPms: vi.fn() };
  const aiTasks = { enqueue: vi.fn() };
  const rewards = { recordFinalAssessment: vi.fn() };
  const service = new FinalAssessmentService(prisma as never, notifications as never, aiTasks as never, rewards as never);

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
    prisma.finalAssessment.findMany.mockResolvedValue([]);
    prisma.courseAssignment.findMany.mockResolvedValue([]);
    prisma.courseAssignment.findFirst.mockResolvedValue(null);
    prisma.finalAssessmentEvent.findMany.mockResolvedValue([]);
    prisma.aiTask.findMany.mockResolvedValue([]);
  });

  describe('recordEvent limit', () => {
    it('refuses the 901st event of one user within a minute, and counts each user on their own', async () => {
      const limited = new FinalAssessmentService(prisma as never, notifications as never, aiTasks as never, rewards as never);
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

    it('marks the draft USED in the same transaction, only a READY draft of this workspace and this user', async () => {
      prisma.user.findFirst.mockResolvedValue({ userId: 'BS23001', name: 'Rafi', archivedAt: null });
      prisma.finalAssessment.findFirst.mockResolvedValue(null);
      prisma.finalAssessment.create.mockResolvedValue(row());
      prisma.aiQuestionDraft.updateMany.mockResolvedValue({ count: 1 });
      await service.assign(pm, input, 'D1');
      expect(prisma.aiQuestionDraft.updateMany).toHaveBeenCalledWith({
        where: { id: 'D1', workspaceId: 'ws-1', userId: 'BS23001', status: 'READY' },
        data: { status: 'USED' },
      });
      expect(prisma.$transaction).toHaveBeenCalled();
    });

    it('refuses a draft that is not READY or was used already, and creates nothing', async () => {
      prisma.user.findFirst.mockResolvedValue({ userId: 'BS23001', name: 'Rafi', archivedAt: null });
      prisma.finalAssessment.findFirst.mockResolvedValue(null);
      prisma.aiQuestionDraft.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.assign(pm, input, 'D1')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.finalAssessment.create).not.toHaveBeenCalled();
    });

    describe('assignFromDraft', () => {
      const dq = (id: number, text: string): AiAssessmentQuestion => ({ id, type: 'THEORY', topic: 'Git', text, options: [], correctOption: null, expectedPoints: ['p'] });
      const draft = (over: Record<string, unknown> = {}) => ({
        id: 'D1', workspaceId: 'ws-1', userId: 'BS23001', period: 'WEEKLY', status: 'READY', setup: { ...setup, durationMin: 20 },
        periodStart: new Date('2026-11-28'), periodEnd: new Date('2026-12-04'), assessmentDate: new Date('2026-12-04'),
        questions: [dq(1, 'One'), dq(2, 'Two')], ...over,
      });
      const ready = () => {
        prisma.user.findFirst.mockResolvedValue({ userId: 'BS23001', name: 'Rafi', archivedAt: null });
        prisma.finalAssessment.findFirst.mockResolvedValue(null);
        prisma.finalAssessment.create.mockResolvedValue(row());
        prisma.aiQuestionDraft.updateMany.mockResolvedValue({ count: 1 });
      };

      it('takes the user, period, dates and setup from the draft and only the questions and time from the request', async () => {
        ready();
        prisma.aiQuestionDraft.findFirst.mockResolvedValue(draft());
        await service.assignFromDraft(pm, { draftId: 'D1', questions: [dq(1, 'Two')], durationMin: 45 }).catch(() => undefined);
        // "Two" is the second draft question: the page renumbers after removing the first.
        const data = prisma.finalAssessment.create.mock.calls[0]![0].data;
        expect(data).toMatchObject({ userId: 'BS23001', period: 'WEEKLY', durationMin: 45, workspaceId: 'ws-1' });
        expect(data.questions).toEqual([{ ...dq(1, 'Two') }]);
        expect(data.setup).toMatchObject({ candidate: setup.candidate, durationMin: 45 });
        expect(prisma.aiQuestionDraft.findFirst).toHaveBeenCalledWith({ where: { id: 'D1', workspaceId: 'ws-1' } });
        expect(prisma.aiQuestionDraft.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'D1', userId: 'BS23001', status: 'READY' }) }));
      });

      it('is not found in another workspace, and conflicts when the draft is not READY', async () => {
        prisma.aiQuestionDraft.findFirst.mockResolvedValue(null);
        await expect(service.assignFromDraft(pm, { draftId: 'D1', questions: [dq(1, 'One')], durationMin: 30 })).rejects.toBeInstanceOf(NotFoundException);
        prisma.aiQuestionDraft.findFirst.mockResolvedValue(draft({ status: 'USED' }));
        await expect(service.assignFromDraft(pm, { draftId: 'D1', questions: [dq(1, 'One')], durationMin: 30 })).rejects.toBeInstanceOf(ConflictException);
      });

      it('conflicts when the request names another user or period, and creates nothing', async () => {
        prisma.aiQuestionDraft.findFirst.mockResolvedValue(draft());
        await expect(service.assignFromDraft(pm, { draftId: 'D1', questions: [dq(1, 'One')], durationMin: 30, userId: 'BS99999' })).rejects.toBeInstanceOf(ConflictException);
        await expect(service.assignFromDraft(pm, { draftId: 'D1', questions: [dq(1, 'One')], durationMin: 30, period: 'MONTHLY' })).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.finalAssessment.create).not.toHaveBeenCalled();
      });

      it('answers 400 for an edited question, and creates nothing', async () => {
        prisma.aiQuestionDraft.findFirst.mockResolvedValue(draft());
        await expect(service.assignFromDraft(pm, { draftId: 'D1', questions: [dq(1, 'One, edited')], durationMin: 30 })).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.finalAssessment.create).not.toHaveBeenCalled();
      });
    });

    it('does not touch drafts when no draftId is sent', async () => {
      prisma.user.findFirst.mockResolvedValue({ userId: 'BS23001', name: 'Rafi', archivedAt: null });
      prisma.finalAssessment.findFirst.mockResolvedValue(null);
      prisma.finalAssessment.create.mockResolvedValue(row());
      await service.assign(pm, input);
      expect(prisma.aiQuestionDraft.updateMany).not.toHaveBeenCalled();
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

    describe('the final assessment of a course belongs to the trainee only while the course is assigned', () => {
      const course = (over: Record<string, unknown> = {}) => row({ courseId: 'c1', course: { title: 'React' }, ...over });

      it('is not found without an assignment, on every route that reads the row', async () => {
        prisma.finalAssessment.findFirst.mockResolvedValue(course({ status: 'IN_PROGRESS', startedAt: new Date() }));
        for (const call of [
          () => service.getMine(user, 'fa-1'),
          () => service.start(user, 'fa-1'),
          () => service.saveAnswers(user, 'fa-1', { answers: [] }),
          () => service.recordEvent(user, 'fa-1', { type: 'AWAY' }),
          () => service.submit(user, 'fa-1'),
        ]) {
          await expect(call()).rejects.toBeInstanceOf(NotFoundException);
        }
        expect(prisma.courseAssignment.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({ where: { workspaceId: 'ws-1', userId: 'BS23001', courseId: 'c1' } }),
        );
        expect(prisma.finalAssessment.updateMany).not.toHaveBeenCalled();
      });

      it('is read when the course is assigned', async () => {
        prisma.finalAssessment.findFirst.mockResolvedValue(course());
        prisma.courseAssignment.findFirst.mockResolvedValue({ id: 'a1' });
        await expect(service.getMine(user, 'fa-1')).resolves.toMatchObject({ status: 'ASSIGNED' });
      });

      it('does not ask for an assignment for a Progress Check (no course)', async () => {
        prisma.finalAssessment.findFirst.mockResolvedValue(row());
        await service.getMine(user, 'fa-1');
        expect(prisma.courseAssignment.findFirst).not.toHaveBeenCalled();
      });

      it('lists a Progress Check and the courses assigned to the trainee, nothing else', async () => {
        prisma.courseAssignment.findMany.mockResolvedValue([{ courseId: 'c1' }]);
        await service.listMine(user);
        expect(prisma.finalAssessment.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { workspaceId: 'ws-1', userId: 'BS23001', OR: [{ courseId: null }, { courseId: { in: ['c1'] } }] },
          }),
        );
      });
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
      await expect(service.saveAnswers(user, 'fa-1', { answers: [] })).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.finalAssessment.updateMany).toHaveBeenCalledWith({ where: { id: 'fa-1', status: 'IN_PROGRESS' }, data: expect.objectContaining({ status: 'SUBMITTED', submitReason: 'TIME_UP' }) });
      expect(notifications.notifyAllPms).toHaveBeenCalledWith(prisma, expect.objectContaining({ workspaceId: 'ws-1', category: 'Progress Check submitted' }));
      expect(aiTasks.enqueue).toHaveBeenCalledWith('ws-1', 'PROGRESS_REPORT', 'fa-1', prisma, undefined);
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

    it('on submit locks to SUBMITTED, queues one PROGRESS_REPORT task in the same transaction and tells every PM it is being written', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date(), answers: [{ questionId: 2, answer: 'text', selectedOption: null, secondsTaken: 20 }] }));
      prisma.finalAssessment.updateMany.mockResolvedValue({ count: 1 });
      prisma.finalAssessment.findUniqueOrThrow.mockResolvedValue(row({ status: 'SUBMITTED', startedAt: new Date() }));
      await service.submit(user, 'fa-1');
      expect(prisma.$transaction).toHaveBeenCalled();
      expect(aiTasks.enqueue).toHaveBeenCalledTimes(1);
      expect(aiTasks.enqueue).toHaveBeenCalledWith('ws-1', 'PROGRESS_REPORT', 'fa-1', prisma, undefined);
      expect(prisma.finalAssessment.update).not.toHaveBeenCalled();
      expect(notifications.notifyAllPms).toHaveBeenCalledWith(prisma, expect.objectContaining({
        message: 'Rafi handed in the weekly assessment. The report is being written by the AI agent (AI tasks).',
      }));
    });

    it('builds the report at once when no question is written, queues nothing and says the report is ready', async () => {
      const mcqOnly = [questions[0]];
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date(), questions: mcqOnly, answers: [{ questionId: 1, answer: '', selectedOption: 2, secondsTaken: 5 }] }));
      prisma.finalAssessment.updateMany.mockResolvedValue({ count: 1 });
      prisma.finalAssessment.findUniqueOrThrow.mockResolvedValue(row({ status: 'SUBMITTED', startedAt: new Date() }));
      await service.submit(user, 'fa-1');
      expect(aiTasks.enqueue).not.toHaveBeenCalled();
      expect(prisma.finalAssessment.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'fa-1' }, data: { report: expect.objectContaining({ score: 100, verdict: 'READY_FOR_INDUSTRY' }) } }));
      expect(notifications.notifyAllPms).toHaveBeenCalledWith(prisma, expect.objectContaining({ message: 'Rafi handed in the weekly assessment. The report is ready.' }));
    });

    it('does nothing more when another request already locked the hand-in', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
      prisma.finalAssessment.updateMany.mockResolvedValue({ count: 0 });
      prisma.finalAssessment.findUniqueOrThrow.mockResolvedValue(row({ status: 'SUBMITTED', startedAt: new Date() }));
      await service.submit(user, 'fa-1');
      expect(aiTasks.enqueue).not.toHaveBeenCalled();
      expect(notifications.notifyAllPms).not.toHaveBeenCalled();
    });
  });

  describe('the PM side', () => {
    it('lists with the proctoring counts', async () => {
      prisma.finalAssessment.findMany.mockResolvedValue([row({ id: 'fa-1', status: 'SUBMITTED', report: { score: 47, verdict: 'NEED_IMPROVEMENT', aiUse: { likelihood: 'MEDIUM' } } })]);
      prisma.finalAssessmentEvent.groupBy.mockResolvedValue([{ assessmentId: 'fa-1', rule: 'ANSWER_PASTE', _count: { _all: 2 } }, { assessmentId: 'fa-1', rule: 'AWAY', _count: { _all: 3 } }]);
      const [item] = await service.list(pm);
      expect(prisma.finalAssessment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: 'ws-1' } }));
      expect(item).toMatchObject({ score: 47, verdict: 'NEED_IMPROVEMENT', aiUseLikelihood: 'MEDIUM', reportState: 'READY', eventSummary: { away: 3, questionCopy: 0, answerPaste: 2 } });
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
      expect(aiTasks.enqueue).not.toHaveBeenCalled();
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
      expect(aiTasks.enqueue).not.toHaveBeenCalled();
      expect(notifications.notifyAllPms).not.toHaveBeenCalled();
    });

    it('lets the PM close an overdue assessment (a POST), and refuses one whose time is not over', async () => {
      prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
      await expect(service.close(pm, 'fa-1')).rejects.toBeInstanceOf(ConflictException);
      const overdue = row({ status: 'IN_PROGRESS', startedAt: new Date(Date.now() - 31 * 60_000) });
      prisma.finalAssessment.findFirst.mockResolvedValue(overdue);
      prisma.finalAssessment.updateMany.mockResolvedValue({ count: 1 });
      prisma.finalAssessment.findUniqueOrThrow.mockResolvedValue(row({ status: 'SUBMITTED', submitReason: 'TIME_UP', startedAt: overdue.startedAt }));
      await service.close(pm, 'fa-1');
      expect(prisma.finalAssessment.updateMany).toHaveBeenCalledWith({ where: { id: 'fa-1', status: 'IN_PROGRESS' }, data: expect.objectContaining({ status: 'SUBMITTED', submitReason: 'TIME_UP' }) });
      expect(notifications.notifyAllPms).toHaveBeenCalled();
    });

    describe('reportState and "write the report again"', () => {
      const submitted = (over: Record<string, unknown> = {}) => row({ status: 'SUBMITTED', ...over });

      it.each([
        ['an open task', [{ targetId: 'fa-1', status: 'QUEUED' }], 'WRITING'],
        ['a claimed task', [{ targetId: 'fa-1', status: 'CLAIMED' }, { targetId: 'fa-1', status: 'FAILED' }], 'WRITING'],
        ['a FAILED latest task', [{ targetId: 'fa-1', status: 'FAILED' }], 'WAITING_FOR_PM'],
        ['a CANCELLED latest task', [{ targetId: 'fa-1', status: 'CANCELLED' }, { targetId: 'fa-1', status: 'FAILED' }], 'WAITING_FOR_PM'],
        ['no task', [], 'NONE'],
      ])('shows %s as %s', async (_name, tasks, state) => {
        prisma.finalAssessment.findMany.mockResolvedValue([submitted()]);
        prisma.aiTask.findMany.mockResolvedValue(tasks);
        const [item] = await service.list(pm);
        expect(item?.reportState).toBe(state);
        expect(prisma.aiTask.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ workspaceId: 'ws-1', kind: 'PROGRESS_REPORT' }) }));
      });

      it('is NONE before hand-in and does not ask for tasks', async () => {
        prisma.finalAssessment.findMany.mockResolvedValue([row({ status: 'IN_PROGRESS', startedAt: new Date() })]);
        expect((await service.list(pm))[0]?.reportState).toBe('NONE');
        expect(prisma.aiTask.findMany).not.toHaveBeenCalled();
      });

      it('queues the task again (idempotent enqueue) when the report is missing', async () => {
        prisma.finalAssessment.findFirst.mockResolvedValue(submitted({ answers: [{ questionId: 2, answer: 'text', selectedOption: null, secondsTaken: 9 }] }));
        await service.regrade(pm, 'fa-1');
        expect(aiTasks.enqueue).toHaveBeenCalledWith('ws-1', 'PROGRESS_REPORT', 'fa-1', prisma, pm.pmId);
      });

      it('does not queue when the report exists, and refuses one that is not handed in', async () => {
        prisma.finalAssessment.findFirst.mockResolvedValue(submitted({ report: { score: 1, verdict: 'NEED_IMPROVEMENT', aiUse: { likelihood: 'LOW' } } }));
        await service.regrade(pm, 'fa-1');
        expect(aiTasks.enqueue).not.toHaveBeenCalled();
        prisma.finalAssessment.findFirst.mockResolvedValue(row({ status: 'IN_PROGRESS', startedAt: new Date() }));
        await expect(service.regrade(pm, 'fa-1')).rejects.toBeInstanceOf(ConflictException);
      });
    });

    describe('confirm: the course-final XP', () => {
      const draft = (scores: [number, number]) => ({
        score: 0,
        verdict: 'NEED_IMPROVEMENT',
        transcript: [
          { questionId: 2, type: 'THEORY', topic: 'Git', question: 'Q2', options: [], correctOption: null, answer: 'a', score: scores[0], comment: 'c' },
          { questionId: 3, type: 'THEORY', topic: 'Git', question: 'Q3', options: [], correctOption: null, answer: 'b', score: scores[1], comment: 'c' },
        ],
        aiUse: { likelihood: 'LOW', signals: [], protections: [], disclaimer: '' },
        gaps: [], lessonPlan: [], summary: '',
      });
      const waiting = (over: Record<string, unknown> = {}) =>
        row({ status: 'SUBMITTED', courseId: 'c-1', course: { title: 'Git' }, report: draft([50, 50]), reportConfirmedAt: null, confirmedBy: null, ...over });
      const marks = (a: number, b: number) => ({ marks: [{ questionId: 2, score: a, comment: 'x' }, { questionId: 3, score: b, comment: 'x' }] });

      beforeEach(() => {
        prisma.finalAssessment.findFirst.mockResolvedValue(waiting());
        prisma.finalAssessment.updateMany.mockResolvedValue({ count: 1 });
        prisma.aiTask.findFirst.mockResolvedValue(null);
        rewards.recordFinalAssessment.mockResolvedValue({ created: true, eventId: 'xp-1' });
      });

      it('adds the course-final XP at once for READY_FOR_INDUSTRY (70 or more), after the grades are saved', async () => {
        await service.confirm(pm, 'fa-1', marks(70, 70));
        expect(rewards.recordFinalAssessment).toHaveBeenCalledTimes(1);
        expect(rewards.recordFinalAssessment).toHaveBeenCalledWith({
          workspaceId: 'ws-1', userId: 'BS23001', finalAssessmentId: 'fa-1', mastered: true, occurredAt: expect.any(Date),
        });
        expect(rewards.recordFinalAssessment.mock.invocationCallOrder[0]).toBeGreaterThan(prisma.finalAssessment.updateMany.mock.invocationCallOrder[0]!);
        expect(rewards.recordFinalAssessment.mock.invocationCallOrder[0]).toBeGreaterThan(notifications.notifyUser.mock.invocationCallOrder[0]!);
      });

      it('adds no XP for a lower verdict (69)', async () => {
        await service.confirm(pm, 'fa-1', marks(69, 69));
        expect(prisma.finalAssessment.updateMany).toHaveBeenCalledTimes(1);
        expect(rewards.recordFinalAssessment).not.toHaveBeenCalled();
      });

      it('logs a failed award and still confirms the grades', async () => {
        const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        rewards.recordFinalAssessment.mockRejectedValue(new Error('ledger is down'));
        const detail = await service.confirm(pm, 'fa-1', marks(90, 90));
        expect(detail).toBeDefined();
        expect(prisma.finalAssessment.updateMany).toHaveBeenCalledTimes(1);
        expect(logged).toHaveBeenCalledTimes(1);
        expect(String(logged.mock.calls[0]?.[0])).toContain('ledger is down');
        logged.mockRestore();
      });

      it('adds no XP on a second confirm (409), for a weekly check, or when the save loses the race', async () => {
        prisma.finalAssessment.findFirst.mockResolvedValue(waiting({ reportConfirmedAt: new Date() }));
        await expect(service.confirm(pm, 'fa-1', marks(90, 90))).rejects.toBeInstanceOf(ConflictException);
        prisma.finalAssessment.findFirst.mockResolvedValue(waiting({ courseId: null }));
        await expect(service.confirm(pm, 'fa-1', marks(90, 90))).rejects.toBeInstanceOf(ConflictException);
        prisma.finalAssessment.findFirst.mockResolvedValue(waiting());
        prisma.finalAssessment.updateMany.mockResolvedValue({ count: 0 });
        await expect(service.confirm(pm, 'fa-1', marks(90, 90))).rejects.toBeInstanceOf(ConflictException);
        expect(rewards.recordFinalAssessment).not.toHaveBeenCalled();
      });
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
