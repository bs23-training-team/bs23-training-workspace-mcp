import { All, Controller, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AiTaskService } from '../ai-tasks/index.js';
import { McpHostGuard } from './mcp-host.guard.js';
import { McpTokenGuard } from './mcp-token.guard.js';
import { createMcpServer } from './mcp.server.js';

/**
 * The MCP endpoint. Stateless Streamable HTTP: POST only.
 * Guards run in this order: McpHostGuard (403), then McpTokenGuard (401, 429). No JwtAuthGuard: a normal app JWT is not a valid MCP token.
 */
@Controller('mcp')
export class McpController {
  private readonly handle: ReturnType<typeof toNodeHandler>;

  constructor(tasks: AiTaskService) {
    this.handle = toNodeHandler(createMcpHandler((ctx) => createMcpServer(ctx, tasks)));
  }

  @Post()
  @HttpCode(200)
  @UseGuards(McpHostGuard, McpTokenGuard)
  async post(@Req() req: IncomingMessage & { body?: unknown }, @Res() res: ServerResponse) {
    await this.handle(req, res, req.body);
  }

  @All()
  notAllowed(@Res() res: ServerResponse) {
    res.writeHead(405, { Allow: 'POST', 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed. Use POST.' }));
  }
}
