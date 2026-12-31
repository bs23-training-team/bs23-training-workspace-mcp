import { Module } from '@nestjs/common';
import { AiTasksModule } from '../ai-tasks/ai-tasks.module.js';
import { McpTokensModule } from '../mcp-tokens/mcp-tokens.module.js';
import { McpController } from './mcp.controller.js';
import { McpHostGuard } from './mcp-host.guard.js';
import { McpTokenGuard } from './mcp-token.guard.js';

// MCP pilot. POST /mcp for a Claude agent with a per-PM token. Registered in src/app.module.ts.
@Module({
  imports: [AiTasksModule, McpTokensModule],
  controllers: [McpController],
  providers: [McpHostGuard, McpTokenGuard],
})
export class McpModule {}
