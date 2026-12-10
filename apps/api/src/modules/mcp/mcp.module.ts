import { Module } from '@nestjs/common';
import { McpController } from './mcp.controller.js';
import { McpDevGuard } from './mcp-dev.guard.js';

// SPIKE: not for merge.
@Module({ controllers: [McpController], providers: [McpDevGuard] })
export class McpModule {}
