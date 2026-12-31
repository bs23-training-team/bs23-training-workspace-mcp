import type { AiTaskRecord } from './ai-task.types.js';

/**
 * The PM labels of many tasks of one kind with ONE query: `find` loads every target row at once (id in ...), then each
 * task gets its label from its own row, or `fallback` when the target is gone. A row only counts for a task of its own workspace.
 */
export async function labelByTarget<Row extends { id: string; workspaceId: string }>(
  tasks: AiTaskRecord[],
  find: (ids: string[], workspaceIds: string[]) => Promise<Row[]>,
  label: (row: Row) => string,
  fallback: string,
): Promise<Map<string, string>> {
  const rows = await find(
    [...new Set(tasks.map((task) => task.targetId))],
    [...new Set(tasks.map((task) => task.workspaceId))],
  );
  const byKey = new Map(rows.map((row) => [`${row.workspaceId}/${row.id}`, row]));
  return new Map(
    tasks.map((task) => {
      const row = byKey.get(`${task.workspaceId}/${task.targetId}`);
      return [task.id, row ? label(row) : fallback];
    }),
  );
}
