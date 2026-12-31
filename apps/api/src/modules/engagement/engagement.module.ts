import { Module } from '@nestjs/common';
import { CLOCK, GrowthCoreModule, systemClock } from '../growth-core/index.js';
import { KudosController } from './kudos.controller.js';
import { LeaderboardController } from './leaderboard.controller.js';
import { QuestsController } from './quests.controller.js';
import { LeaderboardPreferenceService } from './leaderboard/leaderboard-preference.service.js';
import { LeaderboardService } from './leaderboard/leaderboard.service.js';
import { QuestsService } from './quests/quests.service.js';
import { KudosQueryModule } from './kudos/kudos-query.module.js';
import { KudosLimitsService } from './kudos/kudos-limits.service.js';
import { KudosService } from './kudos/kudos.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ENGAGEMENT_NOTIFICATIONS } from './ports/engagement-notification.port.js';

// Already registered in src/app.module.ts: do not edit app.module.ts.
// Engagement talks to growth-core only through its exported services (IF-01 ledger, IF-03 rules),
// and sends its notices through the NotificationsService.
@Module({
  imports: [GrowthCoreModule, KudosQueryModule, NotificationsModule],
  controllers: [KudosController, QuestsController, LeaderboardController],
  providers: [
    KudosService,
    KudosLimitsService,
    LeaderboardService,
    LeaderboardPreferenceService,
    QuestsService,
    { provide: CLOCK, useValue: systemClock },
    // The `NotificationsService` has the same two methods as the port, so it is the port.
    { provide: ENGAGEMENT_NOTIFICATIONS, useExisting: NotificationsService },
  ],
  // KudosQueryModule exports KudosQueryService: IF-04, also used by growth-core's badge rule.
  exports: [KudosService, LeaderboardService, LeaderboardPreferenceService, QuestsService, KudosQueryModule],
})
export class EngagementModule {}
