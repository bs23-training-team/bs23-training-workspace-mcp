import { All, Controller, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { localhostHostValidation, toNodeHandler } from '@modelcontextprotocol/node';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpDevGuard } from './mcp-dev.guard.js';
import { createSpikeServer } from './mcp.server.js';

const handle = toNodeHandler(createMcpHandler((ctx) => createSpikeServer(ctx)));
const validateHost = localhostHostValidation();

@Controller('mcp')
export class McpController {
  // Spike: the bearer guard runs first, then Host validation (DNS rebinding), then the MCP handler.
  @Post()
  @HttpCode(200)
  @UseGuards(McpDevGuard)
  async post(@Req() req: IncomingMessage & { body?: unknown }, @Res() res: ServerResponse) {
    if (!validateHost(req, res)) return;
    await handle(req, res, req.body);
  }

  @All()
  @HttpCode(405)
  notAllowed(@Res() res: ServerResponse) {
    res.writeHead(405, { Allow: 'POST', 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed.' }));
  }
}
