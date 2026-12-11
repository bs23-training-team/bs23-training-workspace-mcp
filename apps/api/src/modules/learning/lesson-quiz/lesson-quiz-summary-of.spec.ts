import { describe, expect, it, vi } from 'vitest';
import { LessonQuizService } from './lesson-quiz.service.js';

const LEARNER = { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' } as const;

function setup() {
    const prisma = {
        lessonQuizAttempt: { findMany: vi.fn().mockResolvedValue([]) },
        lessonQuiz: { findMany: vi.fn().mockResolvedValue([]) },
        lessonContent: { findMany: vi.fn().mockResolvedValue([]) },
        courseModule: { findMany: vi.fn().mockResolvedValue([]) },
        courseAssignment: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const service = new LessonQuizService(prisma as never);
    return { prisma, service };
}

/** One handed-in attempt of quiz q1 (lesson l1, module m1, course c1). */
function oneQuiz(prisma: ReturnType<typeof setup>['prisma'], assignedCourses = [{ course: { id: 'c1', title: 'Course 1' } }]) {
    prisma.lessonQuizAttempt.findMany.mockResolvedValue([
        { quizId: 'q1', score: 12, totalMarks: 15, submittedAt: new Date('2026-12-02T10:00:00Z') },
        { quizId: 'q1', score: 6, totalMarks: 15, submittedAt: new Date('2026-12-01T10:00:00Z') },
    ]);
    prisma.lessonQuiz.findMany.mockResolvedValue([{ id: 'q1', lessonId: 'l1' }]);
    prisma.lessonContent.findMany.mockResolvedValue([{ id: 'l1', title: 'Lesson 1', moduleId: 'm1' }]);
    prisma.courseModule.findMany.mockResolvedValue([{ id: 'm1', courseId: 'c1' }]);
    prisma.courseAssignment.findMany.mockResolvedValue(assignedCourses);
}

describe('LessonQuizService.summaryOf', () => {
    it('answers an empty summary without more queries when the learner handed nothing in', async () => {
        const { prisma, service } = setup();

        const result = await service.summaryOf(LEARNER);

        expect(result).toEqual({ quizzesTaken: 0, attempts: 0, averageBestPct: null, items: [] });
        expect(prisma.lessonQuiz.findMany).not.toHaveBeenCalled();
    });

    it('reads only the caller’s own handed-in attempts, in the caller’s workspace', async () => {
        const { prisma, service } = setup();

        await service.summaryOf(LEARNER);

        expect(prisma.lessonQuizAttempt.findMany.mock.calls[0]![0].where).toMatchObject({
            userId: 'BS23001',
            workspaceId: 'ws1',
            status: 'SUBMITTED',
        });
    });

    it('groups the attempts of one quiz and names the lesson and the course', async () => {
        const { prisma, service } = setup();
        oneQuiz(prisma);

        const result = await service.summaryOf(LEARNER);

        expect(result.quizzesTaken).toBe(1);
        expect(result.attempts).toBe(2);
        expect(result.items[0]).toMatchObject({
            courseTitle: 'Course 1',
            lessonTitle: 'Lesson 1',
            attempts: 2,
            bestPct: 80,
            latestPct: 80,
        });
    });

    it('leaves out a quiz of a course that is no longer assigned to the learner', async () => {
        const { prisma, service } = setup();
        oneQuiz(prisma, []);

        const result = await service.summaryOf(LEARNER);

        expect(result).toEqual({ quizzesTaken: 0, attempts: 0, averageBestPct: null, items: [] });
    });
});
