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
import { ExpertiseSubmissionJob } from './expertise-submission.job.js';
import { ExpertiseSubmissionService } from './expertise-submission.service.js';
import { ExpertiseProctoringService } from './expertise-proctoring.service.js';
import { ExpertiseAnswersService } from './expertise-answers.service.js';
import { ExpertiseQuestionsService } from './expertise-questions.service.js';
import { AssessmentGradingTaskHandler } from './expertise-grading.handler.js';
import { CourseSuggestionsTaskHandler } from './expertise-course-suggestions.handler.js';
import { ExpertiseResultsPipeline } from './expertise-results-pipeline.js';
import { AiTaskService } from '../ai-tasks/ai-task.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { QuestionSetTaskHandler } from './expertise-question-set.handler.js';
import { ExpertiseTimerService } from './expertise-timer.service.js';
import { ExpertiseSkillProfileController } from './expertise-skill-profile.controller.js';
import { ExpertiseSkillProfileService } from './expertise-skill-profile.service.js';
import { SuggestedCoursesController } from './suggested-courses.controller.js';
import { SuggestedCoursesService } from './suggested-courses.service.js';
import { CourseModule } from '../course/course.module.js';
import { AssessmentOverviewController } from './assessment-overview.controller.js';
import { AssessmentOverviewService } from './assessment-overview.service.js';

// Owner: E03. Already registered in src/app.module.ts: do not edit app.module.ts.
@Module({
  imports: [IdentityModule, NotificationsModule, AiTasksModule, CourseModule],
  controllers: [AssessmentController, AssessmentOverviewController, SuggestedCoursesController, ExpertiseSkillProfileController],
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
    AssessmentGradingTaskHandler,
    CourseSuggestionsTaskHandler,
    {
      provide: ExpertiseResultsPipeline,
      inject: [PrismaService, ExpertiseSkillResultsService, AiTaskService],
      useFactory: (prisma: PrismaService, skillResults: ExpertiseSkillResultsService, aiTasks: AiTaskService) =>
        new ExpertiseResultsPipeline(prisma, skillResults, aiTasks),
    },
    // The deadline sweep. The scheduler (src/scheduler) runs it; it is a plain class, so a factory builds it.
    {
      provide: ExpertiseSubmissionJob,
      inject: [PrismaService, ExpertiseSubmissionService],
      useFactory: (prisma: PrismaService, submissions: ExpertiseSubmissionService) => new ExpertiseSubmissionJob(prisma, submissions),
    },
    ExpertiseTimerService,
    ExpertiseSkillProfileService,
    AssessmentOverviewService,
    SuggestedCoursesService,
  ],
  exports: [ExpertiseSubmissionJob],
})
export class AssessmentModule {}
