import {
    Body,
    Controller,
    Get,
    HttpCode,
    Param,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common';

import type {
    LessonQuizAttemptStarted,
    LessonQuizAttemptSubmitted,
    LessonQuizAttemptView,
    LessonQuizNotReady,
    LessonQuizResult,
} from '@bs23/contracts';

import { Roles } from '../../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../identity/guards/roles.guard.js';
import { learningValidation } from '../dto/base.dto.js';
import { requireLearnerActor, type RequestWithActor } from '../learning.actor.js';
import { LessonQuizService } from './lesson-quiz.service.js';
import { SubmitLessonQuizDto } from './dto/lesson-quiz.dto.js';

/**
 * The HTTP routes of the lesson quiz.
 *
 * ## The path is its own
 *
 * The routes live under `learning/lesson-quizzes`, not under `learning/quizzes`: the topic quiz
 * of E05's other module owns `learning/quizzes` (see `learning/quiz/quiz-admin.controller.ts`),
 * and two modules must not answer the same path. The name says what it is — the quiz of a
 * lesson.
 *
 * ## There is no PM route
 *
 * A learner takes the quiz of a lesson. There is no PM route here, and no PM screen: the
 * generation happens when a learner opens the lesson, and the review of the questions is E11's
 * work, on its own route.
 *
 * The learner is taken from `req.user` only.
 */
@Controller('learning/lesson-quizzes')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('USER')
export class LessonQuizController {
    constructor(private readonly quiz: LessonQuizService) {}

    /** The quiz of a lesson, with the learner's attempts of it. */
    @Get(':lessonId')
    getLessonQuiz(
        @Req() req: RequestWithActor,
        @Param('lessonId') lessonId: string,
    ): Promise<LessonQuizResult> {
        return this.quiz.getLessonQuiz(requireLearnerActor(req), lessonId);
    }

    /** Start an attempt of the quiz of a lesson. */
    @Post(':lessonId/attempts')
    @HttpCode(200)
    startAttempt(
        @Req() req: RequestWithActor,
        @Param('lessonId') lessonId: string,
    ): Promise<LessonQuizAttemptStarted | LessonQuizNotReady> {
        return this.quiz.startAttempt(requireLearnerActor(req), lessonId);
    }

    /** Hand in the answers of an attempt. */
    @Post('attempts/:attemptId/submit')
    @HttpCode(200)
    submitAttempt(
        @Req() req: RequestWithActor,
        @Param('attemptId') attemptId: string,
        @Body(learningValidation(SubmitLessonQuizDto)) dto: SubmitLessonQuizDto,
    ): Promise<LessonQuizAttemptSubmitted> {
        return this.quiz.submitAttempt(
            requireLearnerActor(req),
            attemptId,
            dto.answers.map((answer) => ({
                questionId: answer.questionId,
                selectedOptionId: answer.selectedOptionId ?? null,
            })),
        );
    }

    /** The status of one attempt of the learner. */
    @Get('attempts/:attemptId')
    getAttempt(
        @Req() req: RequestWithActor,
        @Param('attemptId') attemptId: string,
    ): Promise<LessonQuizAttemptView> {
        return this.quiz.getAttempt(requireLearnerActor(req), attemptId);
    }
}
