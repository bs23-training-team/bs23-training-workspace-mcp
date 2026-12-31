import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { NotificationBellService } from './notification-bell.service.js';
import { NotificationPreferenceService } from './notification-preference.service.js';
import { NotificationPreferencesController } from './notification-preferences.controller.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

// Already registered in src/app.module.ts: do not edit app.module.ts.
@Module({
  // IdentityModule exports JwtAuthGuard and RolesGuard, which protect the bell and the preference routes.
  imports: [IdentityModule],
  controllers: [NotificationsController, NotificationPreferencesController],
  providers: [NotificationsService, NotificationBellService, NotificationPreferenceService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
