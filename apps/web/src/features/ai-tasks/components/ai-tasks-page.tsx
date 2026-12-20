"use client";

import { useCallback, useEffect, useState } from "react";
import type { AiTaskPmItem } from "@bs23/contracts";
import { PUBLIC_API_URL } from "@/lib/api-client";
import { formatDateTime } from "@/lib/utils";
import { Alert, Badge, Button, Card, Table, Tabs, Td } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { cancelAiTask, errorText, fetchAiTasks, requeueAiTask, type AiTaskGroup } from "../api";
import { TAB_EMPTY, agentHelpSteps, cancelWarning, canCancel, canRetry, stateLabel, waitingHint } from "../task-state";

/** /pm/ai-tasks: the AI tasks of the workspace. A PM retries a failed or cancelled task, or cancels an open one. */
export function AiTasksPage() {
  const toast = useToast();
  const [group, setGroup] = useState<AiTaskGroup>("open");
  const [tasks, setTasks] = useState<AiTaskPmItem[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [toCancel, setToCancel] = useState<AiTaskPmItem | null>(null);
  const [busyId, setBusyId] = useState("");

  const load = useCallback(async () => {
    try {
      setTasks(await fetchAiTasks(group));
      setLoadError("");
    } catch (cause) {
      setLoadError(errorText(cause));
    }
  }, [group]);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  async function retry(task: AiTaskPmItem) {
    setBusyId(task.id);
    try {
      await requeueAiTask(task.id);
      toast("The task is back in the queue.");
    } catch (cause) {
      toast(errorText(cause), "error");
    } finally {
      setBusyId("");
      await load();
    }
  }

  async function confirmCancel() {
    if (!toCancel) return;
    setBusyId(toCancel.id);
    try {
      await cancelAiTask(toCancel.id);
      toast("The task was cancelled.");
    } catch (cause) {
      toast(errorText(cause), "error");
    } finally {
      setBusyId("");
      setToCancel(null);
      await load();
    }
  }

  const steps = agentHelpSteps(PUBLIC_API_URL);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">AI tasks</h1>
        <p className="text-sm text-muted">Work that a Claude agent does for your workspace, such as writing Skill Assessment questions.</p>
      </div>

      <Alert tone="blue" title="How to run your Claude agent">
        <ol className="list-decimal space-y-1 pl-5">
          {steps.map((step) => <li key={step} className="break-words">{step}</li>)}
        </ol>
      </Alert>

      <Card title="Tasks">
        <Tabs
          label="AI task list"
          value={group}
          onChange={(next) => { setTasks(null); setGroup(next); }}
          tabs={[{ id: "open", label: "Open" }, { id: "finished", label: "Finished" }]}
        />
        {loadError ? (
          <div className="space-y-3 py-2">
            <p role="alert" className="text-sm text-red-700">{loadError}</p>
            <Button variant="secondary" onClick={() => void load()}>Try again</Button>
          </div>
        ) : !tasks ? (
          <p className="py-4 text-sm text-muted">Loading AI tasks…</p>
        ) : tasks.length === 0 ? (
          <p className="py-4 text-sm text-muted">{TAB_EMPTY[group]}</p>
        ) : (
          <Table head={["Task", "State", "Tries", "Claimed by", "Created", "Last error", ""]}>
            {tasks.map((task) => {
              const state = stateLabel(task);
              return (
                <tr key={task.id}>
                  <Td className="max-w-xs whitespace-normal break-words"><span title={task.label}>{task.label}</span></Td>
                  <Td>
                    <Badge tone={state.tone}>{state.text}</Badge>
                    {waitingHint(task) && <p className="mt-1 max-w-48 whitespace-normal text-xs text-amber-800">{waitingHint(task)}</p>}
                  </Td>
                  <Td>{task.attempts}</Td>
                  <Td>{task.claimedBy ?? "–"}</Td>
                  <Td>{formatDateTime(task.createdAt)}</Td>
                  <Td className="max-w-xs whitespace-normal break-words text-xs">{task.lastError ?? "–"}</Td>
                  <Td>
                    <div className="flex gap-2">
                      {canRetry(task) && <Button size="sm" loading={busyId === task.id} onClick={() => void retry(task)}>Retry</Button>}
                      {canCancel(task) && <Button size="sm" variant="secondary" disabled={busyId === task.id} onClick={() => setToCancel(task)}>Cancel</Button>}
                    </div>
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <Dialog
        open={toCancel !== null}
        title="Cancel this AI task?"
        onClose={() => (busyId ? undefined : setToCancel(null))}
        footer={
          <>
            <Button variant="secondary" onClick={() => setToCancel(null)} disabled={busyId !== ""}>Keep it</Button>
            <Button variant="danger" onClick={() => void confirmCancel()} loading={busyId !== ""}>Cancel task</Button>
          </>
        }
      >
        <p className="text-sm"><strong>{toCancel?.label}</strong> will stop.{toCancel && !cancelWarning(toCancel) ? " You can retry it later from this page." : ""}</p>
        {toCancel && cancelWarning(toCancel) && <p className="mt-2 text-sm font-medium text-red-700">{cancelWarning(toCancel)}</p>}
      </Dialog>
    </div>
  );
}
