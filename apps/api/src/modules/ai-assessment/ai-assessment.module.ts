import { Module } from '@nestjs/common';
import { AiTasksModule } from '../ai-tasks/ai-tasks.module.js';
import { GrowthCoreModule } from '../growth-core/index.js';
import { IdentityModule } from '../identity/identity.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AiAssessmentEvidenceService } from './ai-assessment-evidence.service.js';
import { AiAssessmentController, MyFinalAssessmentsController } from './ai-assessment.controller.js';
import { AiAssessmentService } from './ai-assessment.service.js';
import { FinalAssessmentService } from './final-assessment.service.js';
import { ProgressQuestionsTaskHandler } from './progress-questions.handler.js';
import { ProgressReportTaskHandler } from './progress-report.handler.js';

@Module({
  imports: [IdentityModule, NotificationsModule, AiTasksModule, GrowthCoreModule],
  controllers: [AiAssessmentController, MyFinalAssessmentsController],
  providers: [AiAssessmentEvidenceService, AiAssessmentService, FinalAssessmentService, ProgressReportTaskHandler, ProgressQuestionsTaskHandler],
})
export class AiAssessmentModule {}
