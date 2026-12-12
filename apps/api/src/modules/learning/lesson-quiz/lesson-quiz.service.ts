import type { LessonQuizSummary } from '@bs23/contracts';
import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../prisma/prisma.service.js';
import type { LearnerActor } from '../learning.actor.js';
import { summarizeLessonQuizzes, type SubmittedAttemptRow } from './lesson-quiz-summary.js';

/**
 * The results of the lesson quizzes a learner took earlier, for the trainee dashboard.
 *
 * Lesson quizzes are no longer written or taken: every course ends with one final assessment instead. The LessonQuiz tables and
 * their rows stay, so the attempts that were handed in before the change still show up here. This service only reads.
 */
@Injectable()
export class LessonQuizService {
    constructor(private readonly prisma: PrismaService) {}

    /**
     * The lesson quiz results of one learner, for the courses assigned to them. Only handed-in attempts count.
     * It never generates a quiz: it only reads. The trainee dashboard shows it.
     */
    async summaryOf(actor: LearnerActor): Promise<LessonQuizSummary> {
        const { userId, workspaceId } = actor;
        const attempts = await this.prisma.lessonQuizAttempt.findMany({
            where: { userId, workspaceId, status: 'SUBMITTED', score: { not: null } },
            select: { quizId: true, score: true, totalMarks: true, submittedAt: true },
        });
        if (!attempts.length) return summarizeLessonQuizzes([]);

        const quizzes = await this.prisma.lessonQuiz.findMany({
            where: { workspaceId, id: { in: [...new Set(attempts.map((a) => a.quizId))] } },
            select: { id: true, lessonId: true },
        });
        const lessons = await this.prisma.lessonContent.findMany({
            where: { workspaceId, id: { in: quizzes.map((q) => q.lessonId) } },
            select: { id: true, title: true, moduleId: true },
        });
        const modules = await this.prisma.courseModule.findMany({
            where: { workspaceId, id: { in: lessons.map((l) => l.moduleId) } },
            select: { id: true, courseId: true },
        });
        const assigned = await this.prisma.courseAssignment.findMany({
            where: { userId, workspaceId, courseId: { in: modules.map((m) => m.courseId) } },
            select: { course: { select: { id: true, title: true } } },
        });

        const quizLesson = new Map(quizzes.map((q) => [q.id, q.lessonId]));
        const lessonById = new Map(lessons.map((l) => [l.id, l]));
        const courseOfModule = new Map(modules.map((m) => [m.id, m.courseId]));
        const courseTitle = new Map(assigned.map((a) => [a.course.id, a.course.title]));

        const rows: SubmittedAttemptRow[] = [];
        for (const attempt of attempts) {
            const lesson = lessonById.get(quizLesson.get(attempt.quizId) ?? '');
            const courseId = lesson ? courseOfModule.get(lesson.moduleId) : undefined;
            const title = courseId ? courseTitle.get(courseId) : undefined;
            // A quiz of a course that is no longer assigned to the learner is left out.
            if (!lesson || !courseId || title === undefined || attempt.score === null || !attempt.submittedAt) continue;
            rows.push({
                lessonId: lesson.id,
                lessonTitle: lesson.title,
                courseId,
                courseTitle: title,
                score: attempt.score,
                totalMarks: attempt.totalMarks,
                submittedAt: attempt.submittedAt,
            });
        }
        return summarizeLessonQuizzes(rows);
    }
}
