import { Module } from '@nestjs/common';
import { AiTaskHandlerRegistry } from './ai-task-handler.registry.js';
import { AiTaskService } from './ai-task.service.js';

// MCP pilot. The generic AI task queue. Feature modules register their AiTaskHandler in AiTaskHandlerRegistry.
@Module({
  providers: [AiTaskService, AiTaskHandlerRegistry],
  exports: [AiTaskService, AiTaskHandlerRegistry],
})
export class AiTasksModule {}
