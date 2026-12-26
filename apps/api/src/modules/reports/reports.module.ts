import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ReportsAggregator } from './reports.aggregator.js';
import { MyReportsController, ReportsController } from './reports.controller.js';
import { ReportsRepository } from './reports.repository.js';
import { ReportsService } from './reports.service.js';

// Owner: E08. Already registered in src/app.module.ts: do not edit app.module.ts.
// Reference shape: src/health/ (docs/architecture.md §3).
@Module({
  // NotificationsModule: the "Report published" notice to the trainee.
  imports: [IdentityModule, NotificationsModule],
  controllers: [ReportsController, MyReportsController],
  providers: [ReportsRepository, ReportsAggregator, ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
