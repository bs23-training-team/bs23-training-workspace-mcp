import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AiTaskHandlerRegistry } from './ai-task-handler.registry.js';
import { AiTaskPmController } from './ai-task-pm.controller.js';
import { AiTaskPmService } from './ai-task-pm.service.js';
import { AiTaskService } from './ai-task.service.js';

// MCP pilot. The generic AI task queue. Feature modules register their AiTaskHandler in AiTaskHandlerRegistry.
@Module({
  imports: [IdentityModule, NotificationsModule],
  controllers: [AiTaskPmController],
  providers: [AiTaskService, AiTaskPmService, AiTaskHandlerRegistry],
  exports: [AiTaskService, AiTaskHandlerRegistry],
})
export class AiTasksModule {}
