import { Module } from '@nestjs/common';

// Owner: E05. Already registered in src/app.module.ts: do not edit app.module.ts.
//
// IdentityModule exports JwtAuthGuard and RolesGuard, which protect every route here.
// CourseModule exports CourseService, which owns the courses and the lesson markdown.
// GrowthCoreModule exports RewardService, which adds the module XP when a learner completes every lesson of a module.
import { CourseModule } from '../course/course.module.js';
import { GrowthCoreModule } from '../growth-core/index.js';
import { IdentityModule } from '../identity/identity.module.js';
import { LearningController } from './learning.controller.js';
import { LearningService } from './learning.service.js';
import { PmLearnerController } from './pm-learner/pm-learner.controller.js';
import { PmLearnerService } from './pm-learner/pm-learner.service.js';

/**
 * The learning module: the learner's roadmap (courses, topics, lessons, progress) and the PM's read-only view of it.
 */
@Module({
    imports: [IdentityModule, CourseModule, GrowthCoreModule],
    controllers: [LearningController, PmLearnerController],
    providers: [LearningService, PmLearnerService],
    exports: [LearningService],
})
export class LearningModule {}
