import { Module } from '@nestjs/common';
import { AiTasksModule } from '../ai-tasks/ai-tasks.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AssessmentController } from './assessment.controller.js';
import { AssessmentService } from './assessment.service.js';
import { ExpertiseRecommendationsService } from './expertise-recommendations.service.js';
import { ExpertiseSkillResultsService } from './expertise-skill-results.service.js';
import { ExpertiseSkillAnalysisService } from './expertise-skill-analysis.service.js';
import { ExpertiseGradingService } from './expertise-grading.service.js';
import { ExpertiseSubmissionService } from './expertise-submission.service.js';
import { ExpertiseProctoringService } from './expertise-proctoring.service.js';
import { ExpertiseAnswersService } from './expertise-answers.service.js';
import { ExpertiseQuestionsService } from './expertise-questions.service.js';
import { QuestionSetTaskHandler } from './expertise-question-set.handler.js';
import { ExpertiseTimerService } from './expertise-timer.service.js';
import { ExpertiseSkillProfileController } from './expertise-skill-profile.controller.js';
import { ExpertiseSkillProfileService } from './expertise-skill-profile.service.js';
import { IntakeQuestionsService } from './intake-questions.service.js';

// Owner: E03. Already registered in src/app.module.ts: do not edit app.module.ts.
@Module({
  imports: [IdentityModule, NotificationsModule, AiTasksModule],
  controllers: [AssessmentController, ExpertiseSkillProfileController],
  providers: [
    AssessmentService,
    ExpertiseRecommendationsService,
    ExpertiseSkillResultsService,
    ExpertiseSkillAnalysisService,
    ExpertiseGradingService,
    ExpertiseSubmissionService,
    ExpertiseProctoringService,
    ExpertiseAnswersService,
    ExpertiseQuestionsService,
    QuestionSetTaskHandler,
    ExpertiseTimerService,
    ExpertiseSkillProfileService,
    IntakeQuestionsService,
  ],
})
export class AssessmentModule {}
