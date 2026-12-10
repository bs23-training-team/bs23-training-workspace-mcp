import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { McpTokensController } from './mcp-tokens.controller.js';
import { McpTokensService } from './mcp-tokens.service.js';

// MCP pilot. Registered in src/app.module.ts. The /mcp endpoint comes in the next PR and will use McpTokensService.authenticate.
@Module({
  imports: [IdentityModule],
  controllers: [McpTokensController],
  providers: [McpTokensService],
  exports: [McpTokensService],
})
export class McpTokensModule {}
