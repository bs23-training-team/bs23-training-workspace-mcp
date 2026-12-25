import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AssessmentModule } from '../modules/assessment/assessment.module.js';
import { GrowthCoreModule } from '../modules/growth-core/growth-core.module.js';
import { IdentityModule } from '../modules/identity/identity.module.js';
import { ScheduledJobsService } from './scheduled-jobs.service.js';

/**
 * The background jobs of the API (see ScheduledJobsService). Registered once in app.module.ts.
 * ConfigService comes from the global ConfigModule.
 */
@Module({
  imports: [ScheduleModule.forRoot(), AssessmentModule, GrowthCoreModule, IdentityModule],
  providers: [ScheduledJobsService],
})
export class ScheduledJobsModule {}
