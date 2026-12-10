import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { AddressInfo } from 'node:net';
import { McpModule } from '../src/modules/mcp/mcp.module.js';

// SPIKE: proves an MCP client can connect to /mcp inside Nest, list tools and call one.
describe('MCP handshake (spike)', () => {
  const token = 'spike-test-token';
  let app: INestApplication;
  let url: URL;
  const previous = { token: process.env.MCP_DEV_TOKEN, env: process.env.NODE_ENV };

  beforeAll(async () => {
    process.env.MCP_DEV_TOKEN = token;
    const moduleRef = await Test.createTestingModule({ imports: [McpModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = new URL(`http://localhost:${port}/mcp`);
  });

  afterAll(async () => {
    await app.close();
    if (previous.token === undefined) delete process.env.MCP_DEV_TOKEN;
    else process.env.MCP_DEV_TOKEN = previous.token;
    process.env.NODE_ENV = previous.env;
  });

  async function connect(bearer: string) {
    const client = new Client({ name: 'spike-test', version: '0.0.0' });
    const transport = new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${bearer}` } },
    });
    await client.connect(transport);
    return client;
  }

  it('lists tools and calls whoami and list_ai_tasks', async () => {
    const client = await connect(token);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual(['list_ai_tasks', 'whoami']);

      const who = await client.callTool({ name: 'whoami', arguments: {} });
      const text = (who.content as { type: string; text: string }[])[0].text;
      console.log('whoami ->', text);
      const parsed = JSON.parse(text);
      expect(parsed['factory ctx.authInfo']).toMatchObject({ clientId: 'dev-pm', extra: { workspaceId: 'dev' } });
      expect(parsed['tool ctx.http.authInfo']).toMatchObject({ clientId: 'dev-pm', extra: { workspaceId: 'dev' } });

      const list = await client.callTool({ name: 'list_ai_tasks', arguments: {} });
      expect(JSON.parse((list.content as { text: string }[])[0].text)).toEqual({ tasks: [] });
    } finally {
      await client.close();
    }
  });

  it('answers 401 for a wrong or missing token, and 405 for GET', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    const wrong = await fetch(url, { method: 'POST', headers: { ...headers, Authorization: 'Bearer nope' }, body });
    expect(wrong.status).toBe(401);
    const none = await fetch(url, { method: 'POST', headers, body });
    expect(none.status).toBe(401);
    const get = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    expect(get.status).toBe(405);
    await expect(connect('nope')).rejects.toThrow();
  });

  it('refuses everything in production', async () => {
    process.env.NODE_ENV = 'production';
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: '{}',
      });
      expect(res.status).toBe(401);
    } finally {
      process.env.NODE_ENV = previous.env;
    }
  });

  it('rejects a non-localhost Host header', async () => {
    const { request } = await import('node:http');
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        { host: '127.0.0.1', port: url.port, path: '/mcp', method: 'POST',
          headers: { Host: 'evil.example', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } },
        (res) => { res.resume(); resolve(res.statusCode ?? 0); },
      );
      req.on('error', reject);
      req.end('{}');
    });
    expect(status).toBe(403);
  });
});
