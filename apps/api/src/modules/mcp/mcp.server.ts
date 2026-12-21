import { McpServer, type AuthInfo, type CallToolResult, type McpRequestContext } from '@modelcontextprotocol/server';
import { Logger } from '@nestjs/common';
import { z } from 'zod';
import type { AiTaskKind } from '../../generated/prisma/enums.js';
import {
  AI_TASK_LEASE_MS,
  AiTaskService,
  leaseExpiresAt,
  type AiTaskActor,
  type AiTaskFailure,
} from '../ai-tasks/index.js';

/** Said in the tool descriptions and in the PM connect text: one saved result can queue the next task. */
export const KEEP_GOING_TEXT = 'After saving a result, call list_ai_tasks again and keep going until no task is queued.';

const STATUSES = ['QUEUED', 'CLAIMED', 'DONE', 'FAILED', 'CANCELLED'] as const;
const taskId = z.string().min(1).max(100);
/** A task written in batches (a question set of more than 10 questions): the 1-based batch number. */
const batch = z.number().int().min(1).max(1000).optional();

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

const logger = new Logger('McpTools');

/**
 * Runs one tool. An unexpected error (a bug, a database failure) is logged on the server with the tool name, the task id and the error,
 * and the agent gets only `internal_error`: the original message is never sent to it.
 */
export async function guardTool(
  name: string,
  taskIdOf: string | undefined,
  work: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await work();
  } catch (error) {
    logger.error(
      `MCP tool ${name} failed${taskIdOf ? ` (taskId ${taskIdOf})` : ''}: ${error instanceof Error ? error.message : String(error)}`,
      error instanceof Error ? error.stack : undefined,
    );
    return toolError('internal_error', 'Server error. Try again later.');
  }
}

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
  // The kind filter follows the AiTaskKind enum, minus kinds with no handler (the rule AiTaskService applies).
  const kinds = tasks.supportedKinds();
  const kindSchema = kinds.length > 0 ? z.enum(kinds as [AiTaskKind, ...AiTaskKind[]]) : z.never();

  const actorFor = (authInfo: AuthInfo | undefined): AiTaskActor | null => {
    const actor = identityOf(authInfo);
    return actor && actor.tokenId === factoryIdentity.tokenId ? actor : null;
  };
  const denied = toolError('unauthorized', 'The token does not match this request.');

  server.registerTool(
    'list_ai_tasks',
    {
      description:
        'List AI tasks of your workspace. status defaults to QUEUED (tasks you can claim, including claims that expired). Returns id, kind, status, createdAt, attempts, claimedByMe and a one-line summary. ' + KEEP_GOING_TEXT,
      inputSchema: z.object({
        status: z.enum(STATUSES).optional(),
        kind: kindSchema.optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async (args, toolCtx) => {
      return guardTool('list_ai_tasks', undefined, async () => {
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
      return guardTool('claim_ai_task', args.taskId, async () => {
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
      });
    },
  );

  server.registerTool(
    'get_task_context',
    {
      description:
        'Read what you need to do a task you have claimed (instructions, limits and the data to work from). A task written in batches has totalBatches in its context: pass batch (1-based) to read the plan of that batch.',
      inputSchema: z.object({ taskId, batch }),
    },
    async (args, toolCtx) => {
      return guardTool('get_task_context', args.taskId, async () => {
        const actor = actorFor(toolCtx.http?.authInfo);
        if (!actor) return denied;
        const result = await tasks.readContext(actor, args.taskId, { batch: args.batch });
        if (!result.ok) return failure(result);
        return toolOk({
          taskId: result.value.task.id,
          kind: result.value.task.kind,
          leaseExpiresAt: leaseExpiresAt(result.value.task)?.toISOString() ?? null,
          context: result.value.context,
        });
      });
    },
  );

  server.registerTool(
    'save_task_result',
    {
      description:
        'Save the result of a task you have claimed. The server validates it. When it is not acceptable you get isError with a code and message; fix it and save again (a task fails on the 3rd rejected save in a row; a claim does not count). For a task written in batches pass batch with the questions of that batch: a saved batch is only kept until every batch is saved, and it resets the count of rejected saves. When a save queues the next task the answer has nextTasks (kind and targetId). ' + KEEP_GOING_TEXT,
      inputSchema: z.object({ taskId, result: z.record(z.string(), z.unknown()), batch }),
    },
    async (args, toolCtx) => {
      return guardTool('save_task_result', args.taskId, async () => {
        const actor = actorFor(toolCtx.http?.authInfo);
        if (!actor) return denied;
        const saved = await tasks.saveResult(actor, args.taskId, args.result, { batch: args.batch });
        if (!saved.ok) return failure(saved);
        const output = saved.value.output;
        return toolOk({
          taskId: saved.value.task.id,
          status: saved.value.task.status,
          ...(typeof output === 'object' && output !== null ? (output as Record<string, unknown>) : {}),
        });
      });
    },
  );

  return server;
}
