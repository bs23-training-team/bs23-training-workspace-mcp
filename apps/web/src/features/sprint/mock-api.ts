"use client";

// The mock left over from the sprint module.
//
// The sprint screens (the trainee's Daily Sprint and the PM's team sheet) are connected to the
// API, so they no longer read or write the mock store. This file keeps the two functions that
// still belong to screens of **other** modules, which have no API for their sprint data yet:
//
// - `verifyTaskOwner` — the trainee profile page (E02) shows the sprint tasks of a user and
//   lets the PM record the owner's answer. The API has `POST /pm/sprint/tasks/:id/owner-reply`
//   (P7), but that route needs a task id from the API, and the profile page shows mock tasks.
//   When E02 connects its profile page, this function goes away with it.
// - `alertStaleOwnerApprovals` — the shell tells a PM about tasks whose owner has not replied
//   for a day. The API has the query but no route for it yet.
//
// Delete this file when the last of the two screens is connected (docs/web-api-integration.md).

import { type SprintTask } from "@/lib/mock/types";
import { notify } from "@/lib/mock/core";
import { mutate, getDB } from "@/lib/mock/store";
import { nameOf, traineeOf } from "@/lib/mock/selectors";

const DAY_MS = 24 * 60 * 60 * 1000;

const staleApproval = (t: SprintTask) => t.verification === "PENDING" && !!t.ownerRequestedAt && Date.now() - Date.parse(t.ownerRequestedAt) >= DAY_MS;

/**
 * Tells each PM once about tasks that are still awaiting an owner's approval after a day.
 */
export function alertStaleOwnerApprovals(): number {
  const pending = getDB().sprintTasks.filter((t) => staleApproval(t) && !t.pendingAlertSent);
  if (!pending.length) return 0;
  mutate((d) => {
    for (const x of d.sprintTasks.filter((t) => staleApproval(t) && !t.pendingAlertSent)) {
      x.pendingAlertSent = true;
      const t = traineeOf(d, x.traineeUserId);
      const owner = d.taskOwners.find((o) => o.id === x.ownerId);
      if (t) notify(d, t.pmId, "Sprint awaiting review", "Task approval still pending", `${owner?.name ?? "The owner"} has not replied about "${x.title}" (${nameOf(d, x.traineeUserId)}) for over a day.`, "/pm/trainees/" + x.traineeUserId);
    }
  });
  return pending.length;
}

