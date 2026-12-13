"use client";

// Real API client for the auth feature (E01): sign-in, sign-out, who is signed in, and passwords.
// Every call returns a `Result`. Routes: apps/api/src/modules/identity/identity.controller.ts.
//
// WHO IS SIGNED IN is decided here, by the API: `restoreSession()` asks `GET /auth/me` through the HttpOnly cookies,
// and the shell (`useApiSession`) waits for the answer. The account it names is kept in memory (`useSessionUser`);
// nothing about it is written to the browser's storage.

import { useEffect, useSyncExternalStore } from "react";
import { ApiError, hasSession, markSignedIn, markSignedOut, onSessionEnded, request } from "@/lib/api-client";
import { fail, ok, type Result } from "@/lib/result";
import type { Resource, Role } from "@/lib/types";

/** What `POST /auth/login`, `/auth/refresh` and `GET /auth/me` return as `user`. */
type ApiUser = {
  id: string;
  name: string;
  email: string;
  role: "PM" | "USER";
  workspaceId: string;
  mustChangePassword: boolean;
  /** Users only. */
  resource?: Resource;
  /** Users only, and only from `GET /auth/me`: the managing PM. */
  pmId?: string;
};

/** The signed-in account as the API reported it. The only copy of "who is signed in" the web keeps, in memory. */
export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  mustChangePassword: boolean;
  /** Users only. */
  resource?: Resource;
};

type LoginResponse = { accessToken: string; refreshToken: string; user: ApiUser };

export type SessionState = "checking" | "signed-in" | "signed-out";

// The answer to "is someone signed in?" is ONE value for the whole app. It must not live in a component's state:
// Next.js keeps visited pages (with their state) and shows them again, so a stale "signed-out" would survive.
let session: SessionState = "checking";
const watchers = new Set<() => void>();

let me: SessionUser | null = null;

function notifyWatchers() {
  watchers.forEach((watcher) => watcher());
}

function setSession(next: SessionState) {
  if (next === session) return;
  session = next;
  notifyWatchers();
}

function setMe(u: ApiUser | null) {
  me = u && { id: u.id, name: u.name, email: u.email, role: u.role === "PM" ? "PM" : "TRAINEE", mustChangePassword: u.mustChangePassword, ...(u.resource ? { resource: u.resource } : {}) };
  notifyWatchers();
}

function watchSession(watcher: () => void) {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");

function forgetAccount() {
  setMe(null);
}

/** Asks the API for the signed-in account and keeps it. A changed name or a forced password change shows at once. */
async function refreshMe() {
  const { user } = await request<{ user: ApiUser }>("/auth/me");
  if (hasSession()) setMe(user); // not if the person signed out while we waited
}

// ----- Sign in and out -----

/** `identifier` is the PM's email or the user's ID (the API decides which table to look in). */
export async function login(identifier: string, password: string, remember: boolean): Promise<Result<{ user: SessionUser }>> {
  try {
    const r = await request<LoginResponse>("/auth/login", { method: "POST", auth: false, body: { identifier: identifier.trim(), password, rememberMe: remember } });
    markSignedIn(); // the API has put the tokens in HttpOnly cookies: the page never sees them
    setMe(r.user);
    setSession("signed-in");
    return ok({ user: me! });
  } catch (e) {
    return fail(errorText(e));
  }
}

/** The page a signed-in account starts on. */
export function homeFor(u: Pick<SessionUser, "role" | "mustChangePassword">) {
  if (u.role === "PM") return "/pm/dashboard";
  if (u.mustChangePassword) return "/change-password";
  return "/trainee/dashboard";
}

/** Ends the session on the server (it also clears the cookies), then forgets the account. */
export async function logout() {
  try {
    await request("/auth/logout", { method: "POST" });
  } catch {
    /* the session may already be over: sign out locally anyway */
  }
  markSignedOut();
  forgetAccount();
  setSession("signed-out");
}

// ----- Who is signed in: the API decides (GET /auth/me), the shell waits for it -----

/**
 * Asks the API who the browser's cookies belong to (the page cannot see the cookies, so it always asks).
 * - "signed-in": the API knows them (the account is read again, so a changed name or forced password change shows).
 * - "signed-out": no valid cookies, or the API ended the session (it was revoked or the account was archived).
 * - "unavailable": the API could not answer. The person is NOT signed out for that.
 */
async function askApi(): Promise<"signed-in" | "signed-out" | "unavailable"> {
  try {
    await refreshMe();
    return hasSession() ? "signed-in" : "signed-out";
  } catch (e) {
    // The API client marks the session over only when the API refuses to renew the cookies. A 401 with the session
    // still marked means the renewal could not be answered.
    return e instanceof ApiError && e.status === 401 && !hasSession() ? "signed-out" : "unavailable";
  }
}

let asking: Promise<void> | null = null;

/** Asks once, however many components wait. "unavailable" does NOT sign the person out. */
function restoreSession() {
  asking ??= askApi()
    .then((answer) => {
      if (answer === "signed-out") forgetAccount();
      setSession(answer === "signed-out" ? "signed-out" : "signed-in");
    })
    .finally(() => {
      asking = null;
    });
  return asking;
}

// The API ended the session while the person was on a page.
if (typeof window !== "undefined") {
  onSessionEnded(() => {
    forgetAccount();
    setSession("signed-out");
  });
}

/**
 * The shell's answer to "is someone signed in?". It starts as "checking" (show a loading screen, never a guess), and becomes "signed-out" as soon as the API ends the session. When the API cannot be reached, the person
 * keeps the account it already has.
 */
export function useApiSession(): SessionState {
  const state = useSyncExternalStore(watchSession, () => session, () => "checking" as const);
  useEffect(() => {
    // Ask unless we already know: the first load, or this tab has not yet seen the API accept the cookies.
    if (session !== "signed-in" || !hasSession()) void restoreSession();
  }, [state]);
  return state;
}

// ----- Passwords -----

/** The answer is always the same. In development the API may also return the reset token (preview link). */
export async function requestPasswordReset(email: string): Promise<Result<{ token?: string }>> {
  try {
    const r = await request<{ resetToken?: string }>("/auth/password/forgot", { method: "POST", auth: false, body: { workEmail: email.trim() } });
    return ok({ token: r.resetToken });
  } catch (e) {
    return fail(errorText(e));
  }
}

export async function resetPassword(token: string, password: string, confirm: string): Promise<Result> {
  if (password !== confirm) return fail("Passwords do not match."); // quick feedback only: the API checks it again
  try {
    await request("/auth/password/reset", { method: "POST", auth: false, body: { token, newPassword: password, confirmPassword: confirm } });
    return ok();
  } catch (e) {
    return fail(errorText(e));
  }
}

/** Also finishes the mandatory first-login change of a temporary password. */
export async function changePassword(current: string, next: string, confirm: string): Promise<Result> {
  if (next !== confirm) return fail("Passwords do not match."); // quick feedback only: the API checks it again
  try {
    await request("/auth/password/change", { method: "POST", body: { currentPassword: current, newPassword: next, confirmPassword: confirm } });
  } catch (e) {
    return fail(errorText(e));
  }
  try {
    await refreshMe(); // the answer says the password no longer has to be changed
  } catch {
    if (me) {
      me = { ...me, mustChangePassword: false }; // changed all the same
      notifyWatchers();
    }
  }
  return ok();
}

/** The signed-in account, from the API (`null` until it has answered, and after sign-out). */
export function useSessionUser(): SessionUser | null {
  return useSyncExternalStore(watchSession, () => me, () => null);
}
