"use client";

// What is left of the auth mock: profile, photo and the session list (until they are connected), and two helpers.
// Sign-in, sign-out and the passwords are real (see ./api).

import { getDB, mutate } from "@/lib/mock/store";
import { userById } from "@/lib/mock/selectors";
import { logout as apiLogout } from "./api";


/** The page a signed-in user starts on. The trainee shell checks assessment progress. */
export function homeFor(userId: string) {
  const db = getDB();
  const u = userById(db, userId);
  if (!u) return "/login";
  if (u.role === "PM") return "/pm/dashboard";
  if (u.mustChangePassword) return "/change-password";
  return "/trainee/dashboard";
}

/**
 * Sign out. The mock sign-in is cleared AT ONCE (the shell reacts and redirects), and the API session and the saved
 * tokens are ended right behind it. The shell calls this one, not the async `logout` in ./api.
 */
export function logout() {
  mutate((d) => {
    d.sessions = d.sessions.filter((s) => s.id !== d.currentSessionId);
    d.currentUserId = null;
    d.currentSessionId = null;
  });
  void apiLogout();
}

