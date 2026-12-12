import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { LearningModule } from '../learning/learning.module.js';
import { DashboardAttendanceReader } from './dashboard.attendance.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';
import { UserSummaryService } from './user-summary.service.js';

// Owner: E01. Already registered in src/app.module.ts: do not edit app.module.ts.
@Module({
  // IdentityModule: the login guards. LearningModule: the course progress rule.
  imports: [IdentityModule, LearningModule],
  controllers: [DashboardController],
  providers: [DashboardService, DashboardAttendanceReader, UserSummaryService],
  exports: [],
})
export class DashboardModule {}
