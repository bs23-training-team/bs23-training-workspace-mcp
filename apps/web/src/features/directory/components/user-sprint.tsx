"use client";

import { useState } from "react";
import type { SprintFigure, SprintTaskView } from "@bs23/contracts";
import { Badge, Card, ErrorState, Loading, Select, Table, Td } from "@/components/ui/ui";
import { formatDay } from "@/lib/utils";
import { getUserSprintBoard, getUserSprintSummary } from "../profile-parts-api";
import { useRead } from "../use-read";

/** A figure the sprint API could not know is shown as "—", never as 0 (PRD NFR-09). */
const figure = (f: SprintFigure, unit = "") => (f.value === null ? "—" : `${f.value}${unit}`);

function DayTasks({ userId, date }: { userId: string; date: string }) {
  const board = useRead(`${userId}|${date}`, () => getUserSprintBoard(userId, date));
  if (board.loading) return <Loading label="Loading tasks…" />;
  if (board.error) return <ErrorState message={board.error} onRetry={board.reload} />;
  const tasks: SprintTaskView[] = board.data?.tasks ?? [];
  if (tasks.length === 0) return <p className="text-sm text-muted">No tasks on this day.</p>;
  return (
    <Table head={["Task", "Category", "Owner", "Planned", "Actual", "Done", "Blocker"]}>
      {tasks.map((x) => (
        <tr key={x.id}>
          <Td className="font-medium">{x.title}</Td>
          <Td>{x.category ?? "Own work"}</Td>
          <Td className="whitespace-normal">
            {x.ownerName ? <span className="font-medium">{x.ownerName}</span> : <span className="text-muted">—</span>}
          </Td>
          <Td>{x.plannedHours}h</Td>
          <Td>{x.actualHours}h</Td>
          <Td>{x.done ? <Badge tone="green">Done</Badge> : <Badge tone="gray">Open</Badge>}</Td>
          <Td className="text-red-700">{x.blocker}</Td>
        </tr>
      ))}
    </Table>
  );
}

/**
 * The Sprint & recent work part of one user's profile, for a PM: the last two weeks of the user (planned and actual hours, task
 * count, submitted and on time) and the tasks of one chosen day. It is read only; the answers come from the sprint API
 * (`GET /pm/sprint/users/:userId/summary` and `/board`) and are the same the user sees on their own sprint page.
 */
export function UserSprint({ userId }: { userId: string }) {
  const summary = useRead(userId, () => getUserSprintSummary(userId));
  const [picked, setPicked] = useState<string | null>(null);

  const days = summary.data ? [...summary.data.days].reverse() : [];
  const withTasks = days.find((d) => d.taskCount.value !== null);
  const date = picked ?? withTasks?.date ?? summary.data?.to ?? "";

  return (
    <div className="space-y-6">
      <Card title="Sprint — last 2 weeks" description={summary.data ? `${formatDay(summary.data.from)} – ${formatDay(summary.data.to)}` : undefined}>
        {summary.loading && <Loading label="Loading sprint…" />}
        {summary.error && <ErrorState message={summary.error} onRetry={summary.reload} />}
        {summary.data && (
          <Table head={["Day", "Tasks", "Planned", "Actual", "Submitted"]}>
            {days.map((d) => (
              <tr key={d.date}>
                <Td className="font-medium">{formatDay(d.date)}</Td>
                <Td>{figure(d.taskCount)}</Td>
                <Td>{figure(d.plannedHours, "h")}</Td>
                <Td>{figure(d.actualHours, "h")}</Td>
                <Td>{d.submitted ? <Badge tone={d.onTime ? "green" : "amber"}>{d.onTime ? "On time" : "After the cutoff"}</Badge> : <Badge tone="gray">Not submitted</Badge>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {summary.data && (
        <Card
          title="Tasks of one day"
          action={
            <Select aria-label="Day" className="w-48" value={date} onChange={(e) => setPicked(e.target.value)}>
              {days.map((d) => (
                <option key={d.date} value={d.date}>
                  {formatDay(d.date)}
                </option>
              ))}
            </Select>
          }
        >
          <DayTasks userId={userId} date={date} />
        </Card>
      )}
    </div>
  );
}
