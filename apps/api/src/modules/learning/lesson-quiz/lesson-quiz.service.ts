import {
    ConflictException,
    ForbiddenException,
    Inject,
    Injectable,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';

import type {
    LessonQuizAttemptStarted,
    LessonQuizAttemptSubmitted,
    LessonQuizAttemptView,
    LessonQuizNotReady,
    LessonQuizOptionView,
    LessonQuizQuestionView,
    LessonQuizResponseResult,
    LessonQuizResult,
    LessonQuizSummary,
    LessonQuizView,
} from '@bs23/contracts';
import { summarizeLessonQuizzes, type SubmittedAttemptRow } from './lesson-quiz-summary.js';

import { PrismaService } from '../../../prisma/prisma.service.js';
import type { LessonQuiz, LessonQuizAttempt, LessonQuizOption, LessonQuizQuestion, LessonQuizResponse } from '../../../generated/prisma/client.js';
import { lockUser } from '../../growth-core/index.js';
import { LESSON_CONTENT_PORT, type LessonContentPort } from '../content/lesson-content.port.js';
import { AiTaskService } from '../../ai-tasks/ai-task.service.js';
import type { LearnerActor } from '../learning.actor.js';

/**
 * The lesson quiz: the quiz of one lesson, and the attempts a learner makes of it.
 *
 * ## What this is
 *
 * A **lesson** has a quiz. A topic does not — that is E05's other quiz, the topic quiz of
 * `learning/quiz/`, which asks E03 for its questions through a port. This one is different:
 * the questions are generated from the markdown of the lesson, they are graded here, and they
 * are stored here.
 *
 * ## The three rules this service exists to keep
 *
 * 1. **A lesson has exactly one quiz.** A Claude agent writes it through the MCP task queue
 *    (the LESSON_QUIZ handler); this service only reads it and queues a task when a lesson has
 *    none. The database holds the rule as a unique index on `(workspaceId, lessonId)`.
 *
 * 2. **The quiz is independent of the progress of the lesson.** Marking a lesson done, skipping
 *    it and taking its quiz are three separate things. This service never writes
 *    `LessonProgress` and never writes a `CompletionEvent`.
 *
 * 3. **The grading is real.** Every question of the quiz is graded against the answer key that
 *    was stored with the quiz, and the feedback of every question comes back with the result.
 *
 * ## What it does not do
 *
 * It does not write E03's tables, it does not ask E03 for anything, and it does not decide
 * whether a question is *correct*. The answer key is the one the validated batch carried; the
 * quality of that key is the PM's review, which is E11's work.
 */
@Injectable()
export class LessonQuizService {
    constructor(
        private readonly prisma: PrismaService,
        @Inject(LESSON_CONTENT_PORT)
        private readonly lessonContent: LessonContentPort,
        private readonly aiTasks: AiTaskService,
    ) {}

    // ------------------------------------------------------------------
    // Reading
    // ------------------------------------------------------------------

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

    /**
     * The quiz of a lesson, with the learner's attempts of it.
     *
     * A Claude agent writes the quiz through the MCP task queue. When the lesson has none yet, the answer says so
     * (`PREPARING`, or `WAITING_FOR_PM` when the task failed or was cancelled) and no quiz is generated here.
     */
    async getLessonQuiz(actor: LearnerActor, lessonId: string): Promise<LessonQuizResult> {
        await this.requireAssignedLesson(actor, lessonId);

        const quiz = await this.findQuiz(actor.workspaceId, lessonId);
        if (!quiz) {
            const state = await this.waitingState(actor, lessonId);
            const lesson = await this.prisma.lessonContent.findFirst({
                where: { id: lessonId, workspaceId: actor.workspaceId },
                select: { title: true },
            });
            return { state, lessonId, lessonTitle: lesson?.title ?? '', quiz: null, attempts: [] };
        }
        const attempts = await this.attemptsOf(actor, quiz.id);

        return {
            state: 'READY',
            lessonId,
            lessonTitle: quiz.lessonTitle,
            quiz: await this.toQuizView(quiz),
            attempts: await Promise.all(
                attempts.map((attempt) => this.toAttemptView(attempt, lessonId)),
            ),
        };
    }

    /**
     * Start an attempt of the quiz of a lesson.
     *
     * A second attempt while one is still open is refused: the learner hands the first one in
     * before starting another, so there is never more than one open attempt.
     */
    async startAttempt(actor: LearnerActor, lessonId: string): Promise<LessonQuizAttemptStarted | LessonQuizNotReady> {
        await this.requireAssignedLesson(actor, lessonId);

        const quiz = await this.findQuiz(actor.workspaceId, lessonId);
        if (!quiz) return { state: await this.waitingState(actor, lessonId) };

        const open = await this.prisma.lessonQuizAttempt.findFirst({
            where: { quizId: quiz.id, userId: actor.userId, status: 'IN_PROGRESS' },
        });
        if (open) {
            throw new ConflictException(
                'You already have an open attempt of this quiz. Hand it in before starting another.',
            );
        }

        const attemptNo = await this.nextAttemptNo(quiz.id, actor.userId);
        const totalMarks = await this.totalMarksOf(quiz.id);

        const attempt = await this.prisma.lessonQuizAttempt.create({
            data: {
                workspaceId: actor.workspaceId,
                quizId: quiz.id,
                userId: actor.userId,
                attemptNo,
                status: 'IN_PROGRESS',
                totalMarks,
            },
        });

        return {
            id: attempt.id,
            quizId: attempt.quizId,
            lessonId,
            attemptNo: attempt.attemptNo,
            status: attempt.status,
            totalMarks: attempt.totalMarks,
            startedAt: attempt.startedAt.toISOString(),
        };
    }

    /**
     * Hand in the answers of an attempt and get the graded result back.
     *
     * The whole submission is one transaction: the responses and the score are written together,
     * so a half-written attempt never exists. The advisory lock serialises two submissions of
     * the same learner, so the second one cannot read a score that the first has not written yet.
     */
    async submitAttempt(
        actor: LearnerActor,
        attemptId: string,
        answers: { questionId: string; selectedOptionId?: string | null }[],
    ): Promise<LessonQuizAttemptSubmitted> {
        return this.prisma.$transaction(async (tx) => {
            await lockUser(tx, actor.userId);

            const attempt = await tx.lessonQuizAttempt.findFirst({
                where: { id: attemptId, userId: actor.userId, workspaceId: actor.workspaceId },
            });
            if (!attempt) {
                throw new NotFoundException('This attempt does not exist.');
            }
            if (attempt.status === 'SUBMITTED') {
                throw new ConflictException('This attempt has already been handed in.');
            }

            const quiz = await tx.lessonQuiz.findUnique({
                where: { id: attempt.quizId },
                include: {
                    questions: {
                        orderBy: { position: 'asc' },
                        include: { options: true },
                    },
                },
            });
            if (!quiz) {
                throw new NotFoundException('The quiz of this attempt does not exist.');
            }

            const chosen = new Map<string, string | null>();
            for (const answer of answers) {
                // The last answer for a question wins: a client that sends a question twice has
                // said twice, and the second one is the answer.
                chosen.set(answer.questionId, answer.selectedOptionId ?? null);
            }

            const responses: LessonQuizResponseResult[] = [];
            let score = 0;

            for (const question of quiz.questions) {
                const selectedId = chosen.get(question.id) ?? null;
                const selected = selectedId
                    ? question.options.find((option) => option.id === selectedId) ?? null
                    : null;

                // An option that belongs to another question is not an answer to this one: it is
                // ignored, and the question counts as unanswered.
                const isCorrect = selected !== null && selected.isCorrect;
                const marksAwarded = isCorrect ? question.marks : 0;
                score += marksAwarded;

                const correct = question.options.find((option) => option.isCorrect);
                if (!correct) {
                    // The database refuses two correct options, and the validator refuses none.
                    // This is the state that must never be reached.
                    throw new ServiceUnavailableException(
                        'This quiz has no correct answer for one of its questions.',
                    );
                }

                responses.push({
                    questionId: question.id,
                    position: question.position,
                    questionText: question.text,
                    type: question.type,
                    selectedOptionId: selected?.id ?? null,
                    selectedLabel: selected?.label ?? null,
                    selectedText: selected?.text ?? null,
                    correctLabel: correct.label,
                    correctText: correct.text,
                    isCorrect,
                    marksAwarded,
                    marks: question.marks,
                    explanation: question.explanation,
                });
            }

            // One insert for all answers. One per question is fifteen round trips, which against a
            // distant database is longer than the five seconds a transaction is allowed.
            await tx.lessonQuizResponse.createMany({
                data: responses.map((response) => ({
                    workspaceId: actor.workspaceId,
                    attemptId: attempt.id,
                    questionId: response.questionId,
                    selectedOptionId: response.selectedOptionId,
                    isCorrect: response.isCorrect,
                    marksAwarded: response.marksAwarded,
                })),
            });

            const submitted = await tx.lessonQuizAttempt.update({
                where: { id: attempt.id },
                data: { status: 'SUBMITTED', score, submittedAt: new Date() },
            });

            return {
                id: submitted.id,
                quizId: submitted.quizId,
                lessonId: quiz.lessonId,
                attemptNo: submitted.attemptNo,
                status: submitted.status,
                score: submitted.score ?? score,
                totalMarks: submitted.totalMarks,
                scorePct:
                    submitted.totalMarks > 0
                        ? Math.round(((submitted.score ?? score) / submitted.totalMarks) * 100)
                        : 0,
                submittedAt: (submitted.submittedAt ?? new Date()).toISOString(),
                responses,
            };
        });
    }

    /** The status of one attempt of the learner, with its feedback once it is handed in. */
    async getAttempt(actor: LearnerActor, attemptId: string): Promise<LessonQuizAttemptView> {
        const attempt = await this.prisma.lessonQuizAttempt.findFirst({
            where: { id: attemptId, userId: actor.userId, workspaceId: actor.workspaceId },
            include: { responses: true },
        });
        if (!attempt) {
            throw new NotFoundException('This attempt does not exist.');
        }
        const quiz = await this.prisma.lessonQuiz.findUnique({
            where: { id: attempt.quizId },
            select: { lessonId: true },
        });
        if (!quiz) {
            throw new NotFoundException('The quiz of this attempt does not exist.');
        }
        return this.toAttemptView(attempt, quiz.lessonId);
    }

    // ------------------------------------------------------------------
    // The quiz of a lesson
    // ------------------------------------------------------------------

    /**
     * What a lesson without a quiz is waiting for. A plain read first: an open task means the quiz is being prepared, a failed or
     * cancelled one means a PM has to retry it (no new task is made). Only a lesson with no task at all gets one queued.
     */
    private async waitingState(actor: LearnerActor, lessonId: string): Promise<'PREPARING' | 'WAITING_FOR_PM'> {
        const where = { workspaceId: actor.workspaceId, kind: 'LESSON_QUIZ' as const, targetId: lessonId };
        const open = await this.prisma.aiTask.findFirst({ where: { ...where, status: { in: ['QUEUED', 'CLAIMED'] } }, select: { id: true } });
        if (open) return 'PREPARING';
        const latest = await this.prisma.aiTask.findFirst({ where, orderBy: { createdAt: 'desc' }, select: { status: true } });
        if (latest && (latest.status === 'FAILED' || latest.status === 'CANCELLED')) return 'WAITING_FOR_PM';

        const lesson = await this.lessonContent.findLessonContent(actor.workspaceId, lessonId);
        if (!lesson) {
            throw new NotFoundException('This lesson has no content yet, so it has no quiz.');
        }
        await this.aiTasks.enqueue(actor.workspaceId, 'LESSON_QUIZ', lessonId);
        return 'PREPARING';
    }

    /** The stored quiz of a lesson, with its questions and options. */
    private async findQuiz(
        workspaceId: string,
        lessonId: string,
    ): Promise<(QuizRow & { lessonTitle: string }) | null> {
        const quiz = await this.prisma.lessonQuiz.findFirst({
            where: { workspaceId, lessonId },
            include: {
                lesson: { select: { title: true } },
                questions: { orderBy: { position: 'asc' }, include: { options: true } },
            },
        });
        if (!quiz) return null;
        return { ...quiz, lessonTitle: quiz.lesson.title };
    }

    // ------------------------------------------------------------------
    // The learner may only see the lessons of the courses they are assigned
    // ------------------------------------------------------------------

    /**
     * The lesson, when the learner is assigned to the course it belongs to.
     *
     * The rule is E04's assignment: a learner who is not assigned to the course of a lesson
     * cannot open that lesson, and so cannot open its quiz. The lesson is looked up through
     * E04's own tables, which E05 reads but never writes.
     *
     * An assignment is made on a *course*, not on a topic or a lesson. So the course of the
     * lesson is found through its topic — the lesson belongs to a topic, and a topic belongs to
     * a course — and that course is what the assignment is checked against.
     */
    private async requireAssignedLesson(actor: LearnerActor, lessonId: string): Promise<void> {
        const lesson = await this.prisma.lessonContent.findFirst({
            where: { id: lessonId, workspaceId: actor.workspaceId },
            select: { moduleId: true },
        });
        if (!lesson) {
            throw new NotFoundException('This lesson does not exist.');
        }

        const module = await this.prisma.courseModule.findFirst({
            where: { id: lesson.moduleId, workspaceId: actor.workspaceId },
            select: { courseId: true },
        });
        if (!module) {
            throw new NotFoundException('This lesson does not exist.');
        }

        const assigned = await this.prisma.courseAssignment.findFirst({
            where: {
                userId: actor.userId,
                workspaceId: actor.workspaceId,
                courseId: module.courseId,
            },
            select: { id: true },
        });
        if (!assigned) {
            throw new ForbiddenException('This course has not been assigned to you.');
        }
    }

    // ------------------------------------------------------------------
    // The views
    // ------------------------------------------------------------------

    private async toQuizView(quiz: QuizRow): Promise<LessonQuizView> {
        const questions = await this.prisma.lessonQuizQuestion.findMany({
            where: { quizId: quiz.id },
            orderBy: { position: 'asc' },
            include: { options: { orderBy: { label: 'asc' } } },
        });

        const view: LessonQuizQuestionView[] = questions.map((question) => ({
            id: question.id,
            position: question.position,
            type: question.type,
            text: question.text,
            marks: question.marks,
            options: question.options.map(
                (option): LessonQuizOptionView => ({
                    id: option.id,
                    label: option.label,
                    text: option.text,
                }),
            ),
        }));

        return {
            id: quiz.id,
            lessonId: quiz.lessonId,
            lessonTitle: quiz.lessonTitle,
            contentHash: quiz.contentHash,
            totalQuestions: quiz.totalQuestions,
            theoreticalCount: quiz.theoreticalCount,
            analyticalCount: quiz.analyticalCount,
            generatedAt: quiz.generatedAt.toISOString(),
            questions: view,
        };
    }

    private async toAttemptView(
        attempt: AttemptRow & { responses?: ResponseRow[] },
        lessonId: string,
    ): Promise<LessonQuizAttemptView> {
        const responses = attempt.responses ?? [];

        // The feedback of a question is only shown once the attempt has been handed in. An open
        // attempt carries no responses, so it carries no feedback either.
        const results: LessonQuizResponseResult[] = [];
        if (attempt.status === 'SUBMITTED' && responses.length > 0) {
            const questions = await this.prisma.lessonQuizQuestion.findMany({
                where: { id: { in: responses.map((response) => response.questionId) } },
                include: { options: true },
            });
            const byId = new Map(questions.map((question) => [question.id, question]));

            for (const response of responses) {
                const question = byId.get(response.questionId);
                if (!question) continue;
                const correct = question.options.find((option) => option.isCorrect);
                const selected = response.selectedOptionId
                    ? question.options.find((option) => option.id === response.selectedOptionId)
                    : undefined;
                results.push({
                    questionId: response.questionId,
                    position: question.position,
                    questionText: question.text,
                    type: question.type,
                    selectedOptionId: response.selectedOptionId,
                    selectedLabel: selected?.label ?? null,
                    selectedText: selected?.text ?? null,
                    correctLabel: correct?.label ?? '',
                    correctText: correct?.text ?? '',
                    isCorrect: response.isCorrect ?? false,
                    marksAwarded: response.marksAwarded ?? 0,
                    marks: question.marks,
                    explanation: question.explanation,
                });
            }
            results.sort((a, b) => a.position - b.position);
        }

        return {
            id: attempt.id,
            quizId: attempt.quizId,
            lessonId,
            attemptNo: attempt.attemptNo,
            status: attempt.status,
            score: attempt.score,
            totalMarks: attempt.totalMarks,
            startedAt: attempt.startedAt.toISOString(),
            submittedAt: attempt.submittedAt ? attempt.submittedAt.toISOString() : null,
            responses: results,
        };
    }

    // ------------------------------------------------------------------
    // The small helpers
    // ------------------------------------------------------------------

    /** The attempts of a learner for a quiz, newest first. */
    private async attemptsOf(actor: LearnerActor, quizId: string): Promise<AttemptRow[]> {
        return this.prisma.lessonQuizAttempt.findMany({
            where: { quizId, userId: actor.userId, workspaceId: actor.workspaceId },
            orderBy: { attemptNo: 'desc' },
        });
    }

    /** The number the next attempt of this learner for this quiz gets. */
    private async nextAttemptNo(quizId: string, userId: string): Promise<number> {
        const last = await this.prisma.lessonQuizAttempt.findFirst({
            where: { quizId, userId },
            orderBy: { attemptNo: 'desc' },
            select: { attemptNo: true },
        });
        return (last?.attemptNo ?? 0) + 1;
    }

    /** The marks the whole quiz is worth: the sum of the marks of its questions. */
    private async totalMarksOf(quizId: string): Promise<number> {
        const questions = await this.prisma.lessonQuizQuestion.findMany({
            where: { quizId },
            select: { marks: true },
        });
        return questions.reduce((total, question) => total + question.marks, 0);
    }
}

/** The stored quiz, with the questions and options the service needs. */
type QuizRow = LessonQuiz & {
    lessonTitle: string;
    questions?: (LessonQuizQuestion & { options: LessonQuizOption[] })[];
};

/** One stored attempt. */
type AttemptRow = LessonQuizAttempt;

/** One stored response of an attempt. */
type ResponseRow = LessonQuizResponse;
