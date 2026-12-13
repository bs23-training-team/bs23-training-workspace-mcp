"use client";

import { type DB, type User } from "@/lib/mock/types";


export function currentUser(db: DB): User | null {
  return db.users.find((u) => u.id === db.currentUserId) ?? null;
}

export function traineeOf(db: DB, userId: string) {
  return db.trainees.find((t) => t.userId === userId);
}

export function userById(db: DB, id?: string) {
  return db.users.find((u) => u.id === id);
}

export function nameOf(db: DB, id?: string) {
  return userById(db, id)?.name ?? "Unknown";
}

