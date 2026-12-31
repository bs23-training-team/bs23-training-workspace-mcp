import { Logger, ForbiddenException, HttpException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { McpTokensService } from '../../../../src/modules/mcp-tokens/mcp-tokens.service.js';
import { McpHostGuard } from '../../../../src/modules/mcp/mcp-host.guard.js';
import { allowedMcpHosts, hostProblem } from '../../../../src/modules/mcp/mcp-hosts.js';
import { MCP_RATE_LIMIT, McpTokenGuard, bearerToken, type McpRequest } from '../../../../src/modules/mcp/mcp-token.guard.js';
import { GRADING_INSTRUCTIONS } from '../../../../src/modules/assessment/expertise-result-instructions.js';
import { KEEP_GOING_TEXT, createMcpServer, guardTool, identityOf, toolError, toolOk } from '../../../../src/modules/mcp/mcp.server.js';

const context = (request: unknown) => ({ switchToHttp: () => ({ getRequest: () => request }) }) as ExecutionContext;

describe('MCP Host validation', () => {
  it('allows only localhost, 127.0.0.1 and [::1] when MCP_ALLOWED_HOSTS is not set', () => {
    for (const value of [undefined, '', '  ,  ']) {
      expect(allowedMcpHosts(value)).toEqual(expect.arrayContaining(['localhost', '127.0.0.1', '[::1]']));
    }
    const allowed = allowedMcpHosts(undefined);
    for (const host of ['localhost', 'localhost:4000', '127.0.0.1:4010', '[::1]:4000']) {
      expect(hostProblem(host, allowed)).toBeNull();
    }
    for (const host of ['evil.example', 'evil.example:4000', 'localhost.evil.example', '10.0.0.5', undefined, '']) {
      expect(hostProblem(host, allowed)).not.toBeNull();
    }
  });

  it('reads a comma separated list, trims and lower-cases it, and replaces the localhost default', () => {
    const allowed = allowedMcpHosts(' API.Example.com , staging.example.com ');
    expect(allowed).toEqual(['api.example.com', 'staging.example.com']);
    expect(hostProblem('api.example.com:443', allowed)).toBeNull();
    expect(hostProblem('localhost', allowed)).not.toBeNull();
  });

  it('McpHostGuard answers 403 for a wrong or missing Host and lets an allowed one through', () => {
    const guard = new McpHostGuard({ get: () => undefined } as unknown as ConfigService);
    expect(guard.canActivate(context({ headers: { host: 'localhost:4000' } }))).toBe(true);
    expect(() => guard.canActivate(context({ headers: { host: 'evil.example' } }))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(context({ headers: {} }))).toThrow(ForbiddenException);
    const custom = new McpHostGuard({ get: () => 'api.example.com' } as unknown as ConfigService);
    expect(custom.canActivate(context({ headers: { host: 'api.example.com' } }))).toBe(true);
    expect(() => custom.canActivate(context({ headers: { host: 'localhost' } }))).toThrow(ForbiddenException);
  });
});

describe('bearerToken', () => {
  it('reads only "Bearer <token>"', () => {
    expect(bearerToken('Bearer abc')).toBe('abc');
    for (const header of [undefined, '', 'Bearer', 'Bearer ', 'Basic abc', 'Token abc', 'bearer abc', 'Bearer a b', ['Bearer abc']]) {
      expect(bearerToken(header)).toBeNull();
    }
  });
});

describe('McpTokenGuard', () => {
  const identity = { tokenId: 'T1', pmId: 'PM1', workspaceId: 'W1' };
  const make = (found: typeof identity | null = identity) => {
    const authenticate = vi.fn().mockResolvedValue(found);
    return { authenticate, guard: new McpTokenGuard({ authenticate } as unknown as McpTokensService) };
  };
  const request = (extra: Record<string, unknown> = {}): McpRequest & Record<string, unknown> => ({
    headers: { authorization: 'Bearer bs23mcp_x' },
    ...extra,
  });

  it('answers 401 without a header, with the wrong scheme and with an unknown, revoked or expired token', async () => {
    const none = make();
    await expect(none.guard.canActivate(context({ headers: {} }))).rejects.toThrow(UnauthorizedException);
    await expect(none.guard.canActivate(context({ headers: { authorization: 'Basic abc' } }))).rejects.toThrow(UnauthorizedException);
    expect(none.authenticate).not.toHaveBeenCalled();
    const unknown = make(null);
    await expect(unknown.guard.canActivate(context(request()))).rejects.toThrow(UnauthorizedException);
    expect(unknown.authenticate).toHaveBeenCalledWith('bs23mcp_x');
  });

  it('ignores a token in the query string or the body', async () => {
    const { guard, authenticate } = make();
    const req = { headers: {}, query: { token: 'bs23mcp_x', access_token: 'bs23mcp_x' }, body: { token: 'bs23mcp_x' } };
    await expect(guard.canActivate(context(req))).rejects.toThrow(UnauthorizedException);
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('puts the identity on req.auth for the MCP handler', async () => {
    const { guard } = make();
    const req = request();
    await expect(guard.canActivate(context(req))).resolves.toBe(true);
    expect(req.auth).toEqual({
      token: 'T1',
      clientId: 'PM1',
      scopes: [],
      extra: { workspaceId: 'W1', pmId: 'PM1', tokenId: 'T1' },
    });
  });

  it(`answers 429 after ${MCP_RATE_LIMIT.limit} requests of one token in a window, and counts tokens separately`, async () => {
    const busy = make({ tokenId: 'RATE-1', pmId: 'PM1', workspaceId: 'W1' });
    for (let index = 0; index < MCP_RATE_LIMIT.limit; index++) {
      await busy.guard.canActivate(context(request()));
    }
    await expect(busy.guard.canActivate(context(request()))).rejects.toMatchObject({ status: 429 });
    await expect(busy.guard.canActivate(context(request()))).rejects.toBeInstanceOf(HttpException);
    const other = make({ tokenId: 'RATE-2', pmId: 'PM1', workspaceId: 'W1' });
    await expect(other.guard.canActivate(context(request()))).resolves.toBe(true);
  });
});

describe('tool helpers', () => {
  it('reads the identity only from the token info', () => {
    const extra = { workspaceId: 'W1', pmId: 'PM1', tokenId: 'T1' };
    expect(identityOf({ token: 'T1', clientId: 'PM1', scopes: [], extra })).toEqual(extra);
    expect(identityOf(undefined)).toBeNull();
    expect(identityOf({ token: 'x', clientId: 'x', scopes: [], extra: { workspaceId: 'W1' } })).toBeNull();
  });

  it('shapes an error result with isError, code and message', () => {
    const result = toolError('not_found', 'Task not found.');
    expect(result.isError).toBe(true);
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({ code: 'not_found', message: 'Task not found.' });
    expect(result.structuredContent).toEqual({ code: 'not_found', message: 'Task not found.' });
    expect(toolOk({ a: 1 }).isError).toBeUndefined();
  });
});

describe('guardTool', () => {
  it('returns the tool result when nothing goes wrong', async () => {
    const result = await guardTool('x', undefined, async () => toolOk({ a: 1 }));
    expect(result.isError).toBeUndefined();
  });

  it('logs an unexpected error and answers internal_error without its message', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const result = await guardTool('save_task_result', 'TASK-1', async () => {
        throw new Error('password=hunter2 relation "AiTask" does not exist');
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toEqual({ code: 'internal_error', message: 'Server error. Try again later.' });
      const text = JSON.stringify(result);
      expect(text).not.toContain('hunter2');
      expect(text).not.toContain('does not exist');
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0][0])).toContain('save_task_result');
      expect(String(log.mock.calls[0][0])).toContain('TASK-1');
      expect(String(log.mock.calls[0][0])).toContain('hunter2');
    } finally {
      log.mockRestore();
    }
  });

  it('handles a thrown value that is not an Error', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const result = await guardTool('list_ai_tasks', undefined, async () => {
        throw 'plain string';
      });
      expect(result.structuredContent).toMatchObject({ code: 'internal_error' });
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });
});

describe('keep going until no task is queued', () => {
  const sentence = 'After saving a result, call list_ai_tasks again and keep going until no task is queued.';

  it('says it in the list and save tool descriptions', () => {
    expect(KEEP_GOING_TEXT).toBe(sentence);
    const server = createMcpServer({ authInfo: { token: 't', clientId: 'PM1', scopes: [], extra: { workspaceId: 'W1', pmId: 'PM1', tokenId: 'T1' } } } as never, { supportedKinds: () => [] } as never);
    const tools = (server as unknown as { _registeredTools: Record<string, { description?: string }> })._registeredTools;
    expect(tools['list_ai_tasks']?.description).toContain(sentence);
    expect(tools['save_task_result']?.description).toContain(sentence);
    expect(tools['save_task_result']?.description).toContain('nextTasks');
  });

  it('tells the grading agent to look again, because the suggestions may be queued', () => {
    expect(GRADING_INSTRUCTIONS.join(' ')).toContain('call list_ai_tasks again and keep going until no task is queued');
  });
});
