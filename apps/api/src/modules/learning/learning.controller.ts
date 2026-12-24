import {
    Body,
    Controller,
    Get,
    Param,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common';

import type {
    LearnerRoadmap,
    LessonCompletionResult,
    RoadmapCourse,
    RoadmapLesson,
    RoadmapTopic,
} from '@bs23/contracts';

import { Roles } from '../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';

import { learningValidation } from './dto/base.dto.js';
import { CompleteLessonDto } from './dto/learning.dto.js';
import { requireLearnerActor, type RequestWithActor } from './learning.actor.js';
import { LearningService } from './learning.service.js';

/**
 * Thin learner HTTP controller for the learning roadmap (docs/architecture.md §3: no Prisma, no
 * business rules).
 *
 * Every route is behind E01's `JwtAuthGuard` and `RolesGuard` and is limited to the `USER` role.
 * The learner is taken from `req.user` only, never from the body, the path or a query string.
 */
@Controller('learning')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('USER')
export class LearningController {
    constructor(private readonly learning: LearningService) {}

    /** Every course the learner is assigned, with the progress of each. */
    @Get('roadmap')
    getRoadmap(@Req() req: RequestWithActor): Promise<LearnerRoadmap> {
        return this.learning.getRoadmap(requireLearnerActor(req));
    }

    /** One assigned course of the learner. */
    @Get('roadmap/:courseId')
    getCourse(
        @Req() req: RequestWithActor,
        @Param('courseId') courseId: string,
    ): Promise<RoadmapCourse> {
        return this.learning.getCourse(requireLearnerActor(req), courseId);
    }

    /** One topic of an assigned course. */
    @Get('roadmap/:courseId/topics/:moduleId')
    getTopic(
        @Req() req: RequestWithActor,
        @Param('courseId') courseId: string,
        @Param('moduleId') moduleId: string,
    ): Promise<RoadmapTopic> {
        return this.learning.getTopic(requireLearnerActor(req), courseId, moduleId);
    }

    /** One lesson of an assigned course. */
    @Get('roadmap/:courseId/lessons/:lessonId')
    getLesson(
        @Req() req: RequestWithActor,
        @Param('courseId') courseId: string,
        @Param('lessonId') lessonId: string,
    ): Promise<RoadmapLesson & { moduleId: string }> {
        return this.learning.getLesson(requireLearnerActor(req), courseId, lessonId);
    }

    /** Mark a lesson of an assigned course as done. */
    @Post('lessons/:lessonId/complete')
    completeLesson(
        @Req() req: RequestWithActor,
        @Param('lessonId') lessonId: string,
        @Body(learningValidation(CompleteLessonDto)) dto: CompleteLessonDto,
    ): Promise<LessonCompletionResult> {
        return this.learning.completeLesson(
            requireLearnerActor(req),
            lessonId,
            dto.videoCompleted === true,
        );
    }
}
