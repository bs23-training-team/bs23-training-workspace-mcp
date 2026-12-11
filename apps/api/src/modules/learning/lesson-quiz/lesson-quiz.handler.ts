import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { AiTaskHandlerRegistry } from '../../ai-tasks/ai-task-handler.registry.js';
import { AiTaskRejection, type AiTaskHandler, type AiTaskRecord, type AiTaskTx } from '../../ai-tasks/ai-task.types.js';
import { hashLessonContent, LESSON_CONTENT_PORT, type LessonContentPort } from '../content/lesson-content.port.js';
import { QuizGroundingError, validateQuizGrounding } from '../quiz/quiz-grounding.js';
import { QuizValidationError, validateQuizContent, type QuizContent } from '../quiz/quiz-output.js';
import { buildQuizPlan } from '../quiz/quiz-plan.js';
import { LESSON_QUIZ_OUTPUT_FORMAT, lessonQuizInstructions, lessonQuizRules } from './lesson-quiz-instructions.js';

const NOT_READY = 'The lesson is not ready for a quiz (missing, no content, or it already has a quiz).';
const CHANGED = 'The lesson changed after the context was read. Read the context again.';

/**
 * A message that names a question position and a rule, never question or option text. The validators already name fields and counts;
 * the one thing they could echo is an unexpected field name, which is cut here.
 */
export function quizMessage(error: QuizValidationError | QuizGroundingError): string {
    if (error instanceof QuizGroundingError) {
        return `question ${error.position} ${error.expectation}.`;
    }
    const match = /^content\.questions\[(\d+)\](.*)$/.exec(error.field);
    const where = match ? `question ${Number(match[1]) + 1}` : error.field;
    const rest = match ? match[2] : '';
    const expectation = error.expectation.startsWith('has an unsupported field') ? 'has an unsupported field' : error.expectation;
    return `${where}${rest}: ${expectation}.`;
}

/**
 * AI task handler for LESSON_QUIZ (F11): a Claude agent writes the quiz of one lesson through MCP.
 * `task.targetId` is the LessonContent id. Every query is scoped by `task.workspaceId`.
 */
@Injectable()
export class LessonQuizTaskHandler implements AiTaskHandler, OnModuleInit {
    readonly kind = 'LESSON_QUIZ' as const;

    constructor(
        private readonly registry: AiTaskHandlerRegistry,
        @Inject(LESSON_CONTENT_PORT) private readonly content: LessonContentPort,
    ) {}

    onModuleInit() {
        this.registry.register(this);
    }

    summary(): string {
        return 'Lesson quiz';
    }

    /** For the PM page and PM notices only. */
    async pmLabel(task: AiTaskRecord, tx: AiTaskTx): Promise<string> {
        const lesson = await tx.lessonContent.findFirst({
            where: { id: task.targetId, workspaceId: task.workspaceId },
            select: { title: true, module: { select: { course: { select: { title: true } } } } },
        });
        return lesson ? `${this.summary()}: ${lesson.title} (${lesson.module.course.title})` : this.summary();
    }

    /** The lesson must exist in the workspace, have content and have no quiz yet. */
    private async ready(tx: AiTaskTx, task: AiTaskRecord) {
        const lesson = await tx.lessonContent.findFirst({
            where: { id: task.targetId, workspaceId: task.workspaceId },
            select: { id: true, title: true },
        });
        if (!lesson) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
        const quiz = await tx.lessonQuiz.findFirst({ where: { lessonId: lesson.id, workspaceId: task.workspaceId }, select: { id: true } });
        if (quiz) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
        const content = await this.content.findLessonContent(task.workspaceId, lesson.id);
        if (!content) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
        return { lesson, content };
    }

    /** The rules, the lesson text (data) and its hash. No learner, PM or course data, no ids. */
    async getContext(task: AiTaskRecord, tx: AiTaskTx) {
        const { content } = await this.ready(tx, task);
        return {
            instructions: lessonQuizInstructions(),
            lessonTitle: content.title,
            lessonMarkdown: content.markdown,
            contentHash: hashLessonContent(content.markdown),
            quizRules: lessonQuizRules(),
            outputFormat: LESSON_QUIZ_OUTPUT_FORMAT,
        };
    }

    /** Validates strictly, checks the lesson did not change, then stores the quiz as ensureQuiz did. */
    async save(task: AiTaskRecord, result: unknown, tx: AiTaskTx) {
        const { lesson, content } = await this.ready(tx, task);

        if (typeof result !== 'object' || result === null || Array.isArray(result)) {
            throw new AiTaskRejection('validation_failed', 'The result must be an object.');
        }
        const { contentHash, questions, ...extra } = result as Record<string, unknown>;
        if (Object.keys(extra).length > 0) throw new AiTaskRejection('validation_failed', 'The result has an unsupported field.');
        if (typeof contentHash !== 'string' || contentHash.length === 0) {
            throw new AiTaskRejection('validation_failed', 'contentHash must be the string from the context.');
        }

        let quiz: QuizContent;
        try {
            quiz = validateQuizContent({ questions }, buildQuizPlan());
            validateQuizGrounding(quiz, content.markdown);
        } catch (error) {
            if (error instanceof QuizValidationError || error instanceof QuizGroundingError) {
                throw new AiTaskRejection('validation_failed', quizMessage(error));
            }
            throw error;
        }

        if (contentHash !== hashLessonContent(content.markdown)) throw new AiTaskRejection('target_not_ready', CHANGED, true);

        try {
            await tx.lessonQuiz.create({
                data: {
                    workspaceId: task.workspaceId,
                    lessonId: lesson.id,
                    contentHash,
                    totalQuestions: quiz.totalCount,
                    theoreticalCount: quiz.theoreticalCount,
                    analyticalCount: quiz.analyticalCount,
                    questions: {
                        create: quiz.questions.map((question) => ({
                            workspaceId: task.workspaceId,
                            position: question.position,
                            type: question.category,
                            text: question.text,
                            explanation: question.explanation,
                            marks: question.marks,
                            options: {
                                create: question.options.map((option) => ({
                                    workspaceId: task.workspaceId,
                                    label: option.label,
                                    text: option.text,
                                    isCorrect: option.isCorrect,
                                })),
                            },
                        })),
                    },
                },
            });
        } catch (error) {
            if ((error as { code?: unknown }).code === 'P2002') throw new AiTaskRejection('target_not_ready', NOT_READY, true);
            throw error;
        }
        return { questions: quiz.totalCount };
    }
}
