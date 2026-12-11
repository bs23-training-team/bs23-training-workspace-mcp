import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';

import type { LessonQuizAttemptStarted } from '@bs23/contracts';
import { LessonQuizService } from './lesson-quiz.service.js';

const LEARNER = { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' } as const;

/** One question of the stored quiz, with its options. */
const question = (
    id: string,
    position: number,
    options: { id: string; label: string; text: string; isCorrect: boolean }[],
) => ({
    id,
    position,
    type: 'THEORETICAL' as const,
    text: `Question ${position}`,
    explanation: `Why ${position}`,
    marks: 1,
    options,
});

const OPTIONS_A = [
    { id: 'o1', label: 'A', text: 'first', isCorrect: true },
    { id: 'o2', label: 'B', text: 'second', isCorrect: false },
    { id: 'o3', label: 'C', text: 'third', isCorrect: false },
    { id: 'o4', label: 'D', text: 'fourth', isCorrect: false },
];

describe('LessonQuizService', () => {
    const prisma = {
        lessonContent: { findFirst: vi.fn() },
        courseModule: { findFirst: vi.fn() },
        courseAssignment: { findFirst: vi.fn() },
        lessonQuiz: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
        aiTask: { findFirst: vi.fn() },
        lessonQuizQuestion: { findMany: vi.fn() },
        lessonQuizAttempt: {
            findFirst: vi.fn(),
            findMany: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
        },
        lessonQuizResponse: { createMany: vi.fn() },
        // The per-user advisory lock that `lockUser` takes inside the transaction.
        $executeRaw: vi.fn(),
        $transaction: vi.fn(),
    };

    const lessonContent = { findLessonContent: vi.fn() };
    const aiTasks = { enqueue: vi.fn() };

    const service = new LessonQuizService(
        prisma as never,
        lessonContent as never,
        aiTasks as never,
    );

    /** A learner who is assigned to the course of the lesson. */
    const assigned = () => {
        prisma.lessonContent.findFirst.mockResolvedValue({ moduleId: 'm1' });
        prisma.courseModule.findFirst.mockResolvedValue({ courseId: 'c1' });
        prisma.courseAssignment.findFirst.mockResolvedValue({ id: 'a1' });
    };

    /** A stored quiz with two questions, in the shape Prisma returns it. */
    const storedQuiz = () => ({
        id: 'q1',
        workspaceId: 'ws1',
        lessonId: 'l1',
        contentHash: 'hash',
        totalQuestions: 2,
        theoreticalCount: 1,
        analyticalCount: 1,
        generatedAt: new Date('2026-12-01T10:00:00Z'),
        createdAt: new Date(),
        updatedAt: new Date(),
        lesson: { title: 'Lesson one' },
        questions: [
            question('qq1', 1, OPTIONS_A),
            // Question 2 has its own options, and its own correct one: option 'x1'.
            question(
                'qq2',
                2,
                OPTIONS_A.map((o) => ({ ...o, id: `x${o.id}`, isCorrect: o.id === 'o1' })),
            ),
        ],
    });

    beforeEach(() => {
        vi.clearAllMocks();
        assigned();
        prisma.lessonQuiz.findFirst.mockResolvedValue(null);
        prisma.lessonQuizQuestion.findMany.mockResolvedValue([]);
        prisma.lessonQuizAttempt.findMany.mockResolvedValue([]);
        prisma.lessonQuizAttempt.findFirst.mockResolvedValue(null);
        prisma.lessonQuizResponse.createMany.mockResolvedValue({ count: 0 });
        // The created attempt carries the number and the marks the service computed, so the
        // mock echoes back what it was given.
        prisma.lessonQuizAttempt.create.mockImplementation(
            (args: { data: { attemptNo: number; totalMarks: number } }) =>
                Promise.resolve({
                    id: 'at1',
                    quizId: 'q1',
                    attemptNo: args.data.attemptNo,
                    status: 'IN_PROGRESS',
                    totalMarks: args.data.totalMarks,
                    startedAt: new Date('2026-12-01T10:00:00Z'),
                }),
        );
        // The score the update writes is the score the service computed, so the mock echoes
        // back what it was given.
        prisma.lessonQuizAttempt.update.mockImplementation(
            (args: { data: { score: number; submittedAt: Date } }) =>
                Promise.resolve({
                    id: 'at1',
                    quizId: 'q1',
                    attemptNo: 1,
                    status: 'SUBMITTED',
                    score: args.data.score,
                    totalMarks: 2,
                    startedAt: new Date('2026-12-01T10:00:00Z'),
                    submittedAt: args.data.submittedAt,
                }),
        );
        lessonContent.findLessonContent.mockResolvedValue({
            workspaceId: 'ws1',
            courseId: 'c1',
            moduleId: 'm1',
            lessonId: 'l1',
            title: 'Lesson one',
            markdown: '# Lesson one',
            contentHash: 'hash',
        });
        prisma.aiTask.findFirst.mockResolvedValue(null);
        aiTasks.enqueue.mockResolvedValue({ created: true });
        // The transaction runs the callback against the same stub client.
        prisma.$transaction.mockImplementation((callback: (tx: unknown) => unknown) =>
            callback(prisma),
        );
    });

    describe('reading the quiz of a lesson', () => {
        it('queues a task and answers PREPARING when the lesson has no quiz and no task', async () => {
            const result = await service.getLessonQuiz(LEARNER, 'l1');

            expect(aiTasks.enqueue).toHaveBeenCalledWith('ws1', 'LESSON_QUIZ', 'l1');
            expect(prisma.lessonQuiz.create).not.toHaveBeenCalled();
            expect(result).toMatchObject({ state: 'PREPARING', lessonId: 'l1', quiz: null, attempts: [] });
        });

        it('answers PREPARING without a new task when one is open', async () => {
            prisma.aiTask.findFirst.mockResolvedValueOnce({ id: 't1' });

            const result = await service.getLessonQuiz(LEARNER, 'l1');

            expect(result.state).toBe('PREPARING');
            expect(aiTasks.enqueue).not.toHaveBeenCalled();
        });

        it('answers WAITING_FOR_PM without a new task when the last task failed or was cancelled', async () => {
            for (const status of ['FAILED', 'CANCELLED']) {
                prisma.aiTask.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ status });
                const result = await service.getLessonQuiz(LEARNER, 'l1');
                expect(result.state).toBe('WAITING_FOR_PM');
            }
            expect(aiTasks.enqueue).not.toHaveBeenCalled();
        });

        it('404s a lesson with no quiz and no content file, and queues nothing', async () => {
            lessonContent.findLessonContent.mockResolvedValue(null);

            await expect(service.getLessonQuiz(LEARNER, 'l1')).rejects.toBeInstanceOf(NotFoundException);
            expect(aiTasks.enqueue).not.toHaveBeenCalled();
        });

        it('answers READY and never queues a task when the lesson already has a quiz', async () => {
            prisma.lessonQuiz.findFirst.mockResolvedValue(storedQuiz());

            const result = await service.getLessonQuiz(LEARNER, 'l1');

            expect(aiTasks.enqueue).not.toHaveBeenCalled();
            expect(result.state).toBe('READY');
            expect(result.quiz).not.toBeNull();
        });

        it('never shows the answer key to the learner', async () => {
            prisma.lessonQuiz.findFirst.mockResolvedValue(storedQuiz());
            prisma.lessonQuizQuestion.findMany.mockResolvedValue([
                {
                    id: 'qq1',
                    position: 1,
                    type: 'THEORETICAL',
                    text: 'Question 1',
                    marks: 1,
                    options: OPTIONS_A,
                },
            ]);

            const result = await service.getLessonQuiz(LEARNER, 'l1');

            expect(result.quiz?.questions[0].options).toHaveLength(4);
            expect(result.quiz?.questions[0].options[0]).toEqual({
                id: 'o1',
                label: 'A',
                text: 'first',
            });
            expect(JSON.stringify(result)).not.toContain('isCorrect');
        });

        it('refuses a learner who is not assigned to the course', async () => {
            prisma.courseAssignment.findFirst.mockResolvedValue(null);

            await expect(service.getLessonQuiz(LEARNER, 'l1')).rejects.toBeInstanceOf(
                ForbiddenException,
            );
        });

        it('404s a lesson that does not exist', async () => {
            prisma.lessonContent.findFirst.mockResolvedValue(null);

            await expect(service.getLessonQuiz(LEARNER, 'l1')).rejects.toBeInstanceOf(
                NotFoundException,
            );
        });
    });

    describe('starting an attempt', () => {
        it('answers the state instead of an attempt while the lesson has no quiz', async () => {
            expect(await service.startAttempt(LEARNER, 'l1')).toEqual({ state: 'PREPARING' });
            expect(prisma.lessonQuizAttempt.create).not.toHaveBeenCalled();
        });

        it('still refuses a learner who is not assigned when starting an attempt', async () => {
            prisma.courseAssignment.findFirst.mockResolvedValue(null);
            await expect(service.startAttempt(LEARNER, 'l1')).rejects.toBeInstanceOf(ForbiddenException);
            expect(aiTasks.enqueue).not.toHaveBeenCalled();
        });

        it('starts an attempt of the existing quiz', async () => {
            prisma.lessonQuiz.findFirst.mockResolvedValue(storedQuiz());
            prisma.lessonQuizQuestion.findMany.mockResolvedValue([
                { id: 'qq1', position: 1, marks: 1 },
                { id: 'qq2', position: 2, marks: 1 },
            ]);

            const attempt = (await service.startAttempt(LEARNER, 'l1')) as LessonQuizAttemptStarted;

            expect(attempt.status).toBe('IN_PROGRESS');
            expect(attempt.totalMarks).toBe(2);
            expect(prisma.lessonQuizAttempt.create).toHaveBeenCalledTimes(1);
        });

        it('refuses a second attempt while one is still open', async () => {
            prisma.lessonQuiz.findFirst.mockResolvedValue(storedQuiz());
            prisma.lessonQuizAttempt.findFirst.mockResolvedValue({ id: 'open' });

            await expect(service.startAttempt(LEARNER, 'l1')).rejects.toBeInstanceOf(
                ConflictException,
            );
            expect(prisma.lessonQuizAttempt.create).not.toHaveBeenCalled();
        });

        it('numbers the attempts for the learner', async () => {
            prisma.lessonQuiz.findFirst.mockResolvedValue(storedQuiz());
            // The lookup for the open attempt asks for an IN_PROGRESS attempt and finds none;
            // the lookup for the last attempt number finds attempt 3.
            prisma.lessonQuizAttempt.findFirst.mockImplementation(
                (args: { where: { status?: string } }) =>
                    Promise.resolve(
                        args.where.status === 'IN_PROGRESS' ? null : { attemptNo: 3 },
                    ),
            );
            prisma.lessonQuizQuestion.findMany.mockResolvedValue([]);

            const attempt = (await service.startAttempt(LEARNER, 'l1')) as LessonQuizAttemptStarted;

            expect(attempt.attemptNo).toBe(4);
        });
    });

    describe('handing in an attempt', () => {
        const openAttempt = () => ({
            id: 'at1',
            quizId: 'q1',
            attemptNo: 1,
            status: 'IN_PROGRESS',
            score: null,
            totalMarks: 2,
            startedAt: new Date(),
            submittedAt: null,
        });

        it('grades every question and writes one response per question', async () => {
            prisma.lessonQuizAttempt.findFirst.mockResolvedValue(openAttempt());
            prisma.lessonQuiz.findUnique.mockResolvedValue(storedQuiz());

            const result = await service.submitAttempt(LEARNER, 'at1', [
                { questionId: 'qq1', selectedOptionId: 'o1' },
                { questionId: 'qq2', selectedOptionId: null },
            ]);

            expect(result.score).toBe(1);
            expect(result.totalMarks).toBe(2);
            expect(result.scorePct).toBe(50);
            expect(result.responses).toHaveLength(2);
            expect(prisma.lessonQuizResponse.createMany).toHaveBeenCalledTimes(1);
            expect(prisma.lessonQuizResponse.createMany.mock.calls[0]![0].data).toHaveLength(2);
        });

        it('says why an answer was wrong', async () => {
            prisma.lessonQuizAttempt.findFirst.mockResolvedValue(openAttempt());
            prisma.lessonQuiz.findUnique.mockResolvedValue(storedQuiz());

            const result = await service.submitAttempt(LEARNER, 'at1', [
                { questionId: 'qq1', selectedOptionId: 'o2' },
                { questionId: 'qq2', selectedOptionId: null },
            ]);

            expect(result.responses[0].isCorrect).toBe(false);
            expect(result.responses[0].selectedLabel).toBe('B');
            expect(result.responses[0].correctLabel).toBe('A');
            expect(result.responses[0].correctText).toBe('first');
            expect(result.responses[0].explanation).toBe('Why 1');
        });

        it('counts an unanswered question as wrong', async () => {
            prisma.lessonQuizAttempt.findFirst.mockResolvedValue(openAttempt());
            prisma.lessonQuiz.findUnique.mockResolvedValue(storedQuiz());

            const result = await service.submitAttempt(LEARNER, 'at1', []);

            expect(result.score).toBe(0);
            expect(result.responses.every((response) => !response.isCorrect)).toBe(true);
            expect(result.responses[0].selectedOptionId).toBeNull();
        });

        it('ignores an option that belongs to another question', async () => {
            prisma.lessonQuizAttempt.findFirst.mockResolvedValue(openAttempt());
            prisma.lessonQuiz.findUnique.mockResolvedValue(storedQuiz());

            const result = await service.submitAttempt(LEARNER, 'at1', [
                { questionId: 'qq2', selectedOptionId: 'o1' },
            ]);

            // 'o1' is the correct option of question 1, not of question 2.
            expect(result.responses[1].isCorrect).toBe(false);
            expect(result.responses[1].selectedOptionId).toBeNull();
        });

        it('refuses an attempt that was already handed in', async () => {
            prisma.lessonQuizAttempt.findFirst.mockResolvedValue({
                ...openAttempt(),
                status: 'SUBMITTED',
            });

            await expect(
                service.submitAttempt(LEARNER, 'at1', [{ questionId: 'qq1' }]),
            ).rejects.toBeInstanceOf(ConflictException);
        });

        it('404s an attempt of another learner', async () => {
            prisma.lessonQuizAttempt.findFirst.mockResolvedValue(null);

            await expect(
                service.submitAttempt(LEARNER, 'at1', [{ questionId: 'qq1' }]),
            ).rejects.toBeInstanceOf(NotFoundException);
        });
    });

    describe('the progress of the lesson', () => {
        it('never writes the lesson progress or a completion event', async () => {
            prisma.lessonQuiz.findFirst.mockResolvedValue(storedQuiz());
            prisma.lessonQuizAttempt.findFirst.mockResolvedValue({
                id: 'at1',
                quizId: 'q1',
                attemptNo: 1,
                status: 'IN_PROGRESS',
                score: null,
                totalMarks: 2,
                startedAt: new Date(),
                submittedAt: null,
            });
            prisma.lessonQuiz.findUnique.mockResolvedValue(storedQuiz());

            await service.submitAttempt(LEARNER, 'at1', [
                { questionId: 'qq1', selectedOptionId: 'o1' },
            ]);

            // The stub has no model for the lesson progress and none for a completion event:
            // the quiz does not write either, so it cannot reach them.
            const stub = prisma as unknown as Record<string, unknown>;
            expect(stub.lessonProgress).toBeUndefined();
            expect(stub.completionEvent).toBeUndefined();
        });
    });
});
