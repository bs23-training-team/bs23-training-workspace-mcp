"use client";

// Real API client for the auth feature (E01): sign-in, sign-out, who is signed in, and passwords.
// Every call returns a `Result`. Routes: apps/api/src/modules/identity/identity.controller.ts.
//
// WHO IS SIGNED IN is decided here, by the API: `restoreSession()` asks `GET /auth/me` through the HttpOnly cookies,
// and the shell (`useApiSession`) waits for the answer. The account it names is kept in memory (`useSessionUser`);
// nothing about it is written to the browser's storage.

import { useEffect, useSyncExternalStore } from "react";
import { ApiError, hasSession, isServerUnavailable, markSignedIn, markSignedOut, onSessionEnded, request, SESSION_CHECK_TIMEOUT_MS } from "@/lib/api-client";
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

/** "unavailable": the API did not answer the session check (slow, starting or down). The person is NOT signed out. */
export type SessionState = "checking" | "signed-in" | "signed-out" | "unavailable";

/** While the API is unavailable, the session check is repeated this often, at most SESSION_RETRY_LIMIT times (about a minute). */
export const SESSION_RETRY_MS = 4_000;
export const SESSION_RETRY_LIMIT = 15;

/** What the person sees (and the sign-in page says) while the server is not answering. */
export const SERVER_STARTING_TEXT = "The server is starting. This can take up to a minute.";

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
  const { user } = await request<{ user: ApiUser }>("/auth/me", { timeoutMs: SESSION_CHECK_TIMEOUT_MS });
  if (hasSession()) setMe(user); // not if the person signed out while we waited
}

// ----- Sign in and out -----

/** `identifier` is the PM's email or the user's ID (the API decides which table to look in). */
export async function login(identifier: string, password: string, remember: boolean): Promise<Result<{ user: SessionUser }>> {
  try {
    const r = await request<LoginResponse>("/auth/login", { method: "POST", auth: false, body: { identifier: identifier.trim(), password, rememberMe: remember } });
    markSignedIn(); // the API has put the tokens in HttpOnly cookies: the page never sees them
    stopRetrying();
    retries = 0;
    setMe(r.user);
    setSession("signed-in");
    return ok({ user: me! });
  } catch (e) {
    return fail(isServerUnavailable(e) ? `${SERVER_STARTING_TEXT} Wait a moment, then press Sign in again.` : errorText(e));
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
 * - "signed-out": the API CLEARLY refused: 401 or 403 (the cookies are not accepted, the session was revoked or the account archived).
 * - "unavailable": the API could not answer (network failure, timeout, 5xx, a 502/504 from the proxy), or a 401 whose cookie renewal
 *   could not be answered. The person is NOT signed out for that.
 */
async function askApi(): Promise<"signed-in" | "signed-out" | "unavailable"> {
  try {
    await refreshMe();
    return hasSession() ? "signed-in" : "signed-out";
  } catch (e) {
    const refused = e instanceof ApiError && (e.status === 401 || e.status === 403) && !e.renewalFailed;
    return refused ? "signed-out" : "unavailable";
  }
}

let asking: Promise<void> | null = null;
let retries = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function stopRetrying() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

/** One more check after SESSION_RETRY_MS, until SESSION_RETRY_LIMIT is used up. Never an endless loop. */
function scheduleRetry() {
  if (retryTimer || retries >= SESSION_RETRY_LIMIT) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    retries += 1;
    void restoreSession();
  }, SESSION_RETRY_MS);
}

/** Asks once, however many components wait. "unavailable" does NOT sign the person out. */
export function restoreSession() {
  asking ??= askApi()
    .then((answer) => {
      if (answer === "signed-out") forgetAccount();
      // A person this tab already knows keeps the page they are on while the API is away.
      const keepsAccount = answer === "unavailable" && me !== null && hasSession();
      if (answer === "unavailable" && !keepsAccount) scheduleRetry();
      else {
        stopRetrying();
        retries = 0;
      }
      setSession(answer === "unavailable" && !keepsAccount ? "unavailable" : answer === "signed-out" ? "signed-out" : "signed-in");
      notifyWatchers(); // the retry count changed
    })
    .finally(() => {
      asking = null;
    });
  return asking;
}

/** The "Try again" button: starts a fresh round of checks. */
export function retrySession() {
  stopRetrying();
  retries = 0;
  notifyWatchers();
  return restoreSession();
}

/** The current answer outside React (the shell reads it through `useApiSession`). */
export function getSessionState(): SessionState {
  return session;
}

/** True when the automatic checks are used up and the person has to press "Try again". */
export function useSessionRetriesUsedUp() {
  return useSyncExternalStore(watchSession, () => session === "unavailable" && retries >= SESSION_RETRY_LIMIT, () => false);
}

// The API ended the session while the person was on a page.
if (typeof window !== "undefined") {
  onSessionEnded(() => {
    forgetAccount();
    setSession("signed-out");
  });
}

/**
 * The shell's answer to "is someone signed in?". It starts as "checking" (show a loading screen, never a guess), and becomes "signed-out" only when the API clearly refuses the cookies.
 * When the API cannot be reached it becomes "unavailable" (the shell says the server is starting and the check repeats); a person this tab already knows keeps the account it has.
 */
export function useApiSession(): SessionState {
  const state = useSyncExternalStore(watchSession, () => session, () => "checking" as const);
  useEffect(() => {
    // Ask unless we already know: the first load, or this tab has not yet seen the API accept the cookies.
    // While "unavailable" the timer in restoreSession repeats the check, so it is not asked again from here.
    if (state === "unavailable") return;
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
