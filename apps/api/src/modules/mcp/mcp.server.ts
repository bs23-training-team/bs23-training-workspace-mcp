import { McpServer, type McpRequestContext } from '@modelcontextprotocol/server';
import { z } from 'zod';

/** One server instance per HTTP request (stateless). ctx.authInfo comes from req.auth. */
export function createSpikeServer(ctx: McpRequestContext) {
  const server = new McpServer({ name: 'bs23-training-mcp-spike', version: '0.0.0' });
  const factoryAuth = ctx.authInfo ?? null;

  server.registerTool(
    'whoami',
    { description: 'Returns the auth info that reached the server (spike).', inputSchema: z.object({}) },
    async (_args, toolCtx) => {
      const result = {
        'factory ctx.authInfo': factoryAuth,
        'tool ctx.http.authInfo': toolCtx.http?.authInfo ?? null,
      };
      return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
    },
  );

  server.registerTool(
    'list_ai_tasks',
    { description: 'Lists AI tasks (spike: always empty).', inputSchema: z.object({}) },
    async () => ({ content: [{ type: 'text' as const, text: JSON.stringify({ tasks: [] }) }] }),
  );

  return server;
}
