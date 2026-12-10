import { McpServer, type AuthInfo, type CallToolResult, type McpRequestContext } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  AI_TASK_LEASE_MS,
  AiTaskService,
  leaseExpiresAt,
  type AiTaskActor,
  type AiTaskFailure,
} from '../ai-tasks/index.js';

const STATUSES = ['QUEUED', 'CLAIMED', 'DONE', 'FAILED', 'CANCELLED'] as const;
const KINDS = ['QUESTION_SET'] as const;
const taskId = z.string().min(1).max(100);

/** Who is calling, from the token. Never from tool input. */
export function identityOf(authInfo: AuthInfo | undefined): AiTaskActor | null {
  const extra = authInfo?.extra as { workspaceId?: unknown; pmId?: unknown; tokenId?: unknown } | undefined;
  if (typeof extra?.workspaceId !== 'string' || typeof extra.pmId !== 'string' || typeof extra.tokenId !== 'string') {
    return null;
  }
  return { workspaceId: extra.workspaceId, pmId: extra.pmId, tokenId: extra.tokenId };
}

const json = (data: unknown): string => JSON.stringify(data);

export const toolOk = (data: Record<string, unknown>): CallToolResult => ({
  content: [{ type: 'text', text: json(data) }],
  structuredContent: data,
});

/** A tool error: `isError: true` with `{ code, message }` as text and as structuredContent. Not an HTTP or protocol error. */
export const toolError = (code: string, message: string, extra: Record<string, unknown> = {}): CallToolResult => {
  const data = { code, message, ...extra };
  return { isError: true, content: [{ type: 'text', text: json(data) }], structuredContent: data };
};

const failure = (f: AiTaskFailure) =>
  toolError(f.code, f.message, f.taskFailed === undefined ? {} : { taskFailed: f.taskFailed });

/**
 * One server per HTTP request (stateless). The factory reads who is calling from `ctx.authInfo`; each tool handler reads it
 * again from `ctx.http.authInfo` and refuses a mismatch.
 */
export function createMcpServer(ctx: McpRequestContext, tasks: AiTaskService): McpServer {
  const factoryIdentity = identityOf(ctx.authInfo);
  if (!factoryIdentity) throw new Error('MCP request without an identity.');

  const server = new McpServer({ name: 'bs23-training-workspace', version: '1.0.0' });

  const actorFor = (authInfo: AuthInfo | undefined): AiTaskActor | null => {
    const actor = identityOf(authInfo);
    return actor && actor.tokenId === factoryIdentity.tokenId ? actor : null;
  };
  const denied = toolError('unauthorized', 'The token does not match this request.');

  server.registerTool(
    'list_ai_tasks',
    {
      description:
        'List AI tasks of your workspace. status defaults to QUEUED (tasks you can claim, including claims that expired). Returns id, kind, status, createdAt, attempts, claimedByMe and a one-line summary.',
      inputSchema: z.object({
        status: z.enum(STATUSES).optional(),
        kind: z.enum(KINDS).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async (args, toolCtx) => {
      const actor = actorFor(toolCtx.http?.authInfo);
      if (!actor) return denied;
      const items = await tasks.list(actor, { status: args.status, kind: args.kind, limit: args.limit ?? 20 });
      return toolOk({
        tasks: items.map(({ task, claimedByMe, summary }) => ({
          id: task.id,
          kind: task.kind,
          status: task.status,
          createdAt: task.createdAt.toISOString(),
          attempts: task.attempts,
          claimedByMe,
          summary,
        })),
      });
    },
  );

  server.registerTool(
    'claim_ai_task',
    {
      description: `Claim a task before working on it. A claim lasts ${AI_TASK_LEASE_MS / 60_000} minutes. Returns taskId, status, claimedAt and leaseExpiresAt.`,
      inputSchema: z.object({ taskId }),
    },
    async (args, toolCtx) => {
      const actor = actorFor(toolCtx.http?.authInfo);
      if (!actor) return denied;
      const result = await tasks.claim(actor, args.taskId);
      if (!result.ok) return failure(result);
      const task = result.value;
      return toolOk({
        taskId: task.id,
        status: task.status,
        claimedAt: task.claimedAt?.toISOString() ?? null,
        leaseExpiresAt: leaseExpiresAt(task)?.toISOString() ?? null,
      });
    },
  );

  server.registerTool(
    'get_task_context',
    {
      description: 'Read what you need to do a task you have claimed (instructions, limits and the data to work from).',
      inputSchema: z.object({ taskId }),
    },
    async (args, toolCtx) => {
      const actor = actorFor(toolCtx.http?.authInfo);
      if (!actor) return denied;
      const result = await tasks.readContext(actor, args.taskId);
      if (!result.ok) return failure(result);
      return toolOk({
        taskId: result.value.task.id,
        kind: result.value.task.kind,
        leaseExpiresAt: leaseExpiresAt(result.value.task)?.toISOString() ?? null,
        context: result.value.context,
      });
    },
  );

  server.registerTool(
    'save_task_result',
    {
      description:
        'Save the result of a task you have claimed. The server validates it. When it is not acceptable you get isError with a code and message; fix it and save again (a task fails after 3 attempts).',
      inputSchema: z.object({ taskId, result: z.record(z.string(), z.unknown()) }),
    },
    async (args, toolCtx) => {
      const actor = actorFor(toolCtx.http?.authInfo);
      if (!actor) return denied;
      const saved = await tasks.saveResult(actor, args.taskId, args.result);
      if (!saved.ok) return failure(saved);
      const output = saved.value.output;
      return toolOk({
        taskId: saved.value.task.id,
        status: saved.value.task.status,
        ...(typeof output === 'object' && output !== null ? (output as Record<string, unknown>) : {}),
      });
    },
  );

  return server;
}
