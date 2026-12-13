"use client";

import { type Position, type AttendanceMode, type Resource } from "@/lib/mock/types";
import { getDB, mutate } from "@/lib/mock/store";
import { todayISO } from "@/lib/utils";


export interface TraineeInput {
  traineeId: string;
  name: string;
  email: string;
  tempPassword?: string;
  position: Position;
  attendanceMode: AttendanceMode;
  resource: Resource;
  onboardDate: string;
  /** Departure date (ISO). Empty is allowed only for a reactivated user whose date is not set yet. */
  periodEnd: string;
  teamIds: string[];
}

/** Moves every active trainee whose period has ended to the Archive. Returns how many were archived. */
export function archiveExpiredTrainees(): number {
  const today = todayISO();
  // An empty periodEnd means no end date is set (reactivated user): never auto-archived.
  const expired = (t: { archivedAt?: string; periodEnd: string }) => !t.archivedAt && !!t.periodEnd && t.periodEnd <= today;
  if (!getDB().trainees.some(expired)) return 0;
  let n = 0;
  mutate((d) => {
    for (const t of d.trainees) {
      if (!expired(t)) continue;
      t.archivedAt = today;
      n++;
    }
    d.sessions = d.sessions.filter((s) => !d.trainees.some((t) => t.userId === s.userId && t.archivedAt));
  });
  return n;
}

