"use client";

// The one place that talks to the NestJS API (docs/web-api-integration.md, section 4).
// - The browser calls the API through the web app's own /api path (a Next.js rewrite to API_ORIGIN, see next.config.ts), so the
//   page and the API are one site. No token is kept by this code: the API puts the access and refresh tokens in HttpOnly
//   cookies, which page scripts cannot read (docs/architecture.md, section 6.1). Requests carry them with `credentials: include`.
// - Every request adds `X-Requested-With: bs23-web`: the API refuses a state-changing cookie request without it (CSRF).
// - On a 401 it asks `POST /auth/refresh` (the refresh cookie) for new cookies ONCE and repeats the call. Tabs refresh one at a time.
// - Throws an ApiError whose message is the API's own message.

import { removeLegacyStorage } from "./legacy-storage";
import { trimTrailingSlashes } from "./utils";

/** Where the browser sends API calls: the web app's own origin, rewritten to the API by the server. */
const BASE_URL = "/api";
/**
 * The API's own public address. The browser does NOT call it. It is only shown to the person who sets up an MCP agent
 * (an agent is not a browser and calls the API directly with an MCP token).
 */
export const PUBLIC_API_URL = trimTrailingSlashes(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000");
export const CSRF_HEADER = { "X-Requested-With": "bs23-web" } as const;
const REFRESH_LOCK = "bs23-api-refresh";
/** When any tab last renewed the cookies (a time, not a secret). A tab that waited for the lock reads it to skip a second refresh. */
const REFRESHED_AT_KEY = "bs23-api-refreshed-at";

// Old tokens and the old browser mock store are removed on load so nothing stale stays readable in the browser.
if (typeof window !== "undefined") removeLegacyStorage();

// Whether this tab has seen the API accept the person. The cookies themselves are invisible to scripts, so this is the
// only "signed in" fact the page has. It is not a secret and it is not kept: after a reload the app asks GET /auth/me.
let signedIn = false;
export function hasSession() {
  return signedIn;
}
export function markSignedIn() {
  signedIn = true;
}
export function markSignedOut() {
  signedIn = false;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Machine code some routes add, e.g. VERIFICATION_LINK_EXPIRED. */
    public readonly code?: string,
    /** Extra data some routes add, e.g. the current value of a cell on CELL_CONFLICT. */
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** The `rows` list some answers carry at the top level of their body (the 400 of the user upload). Only set for a call that asked for it with `keepRows`; `declare` so no other error even has the property. */
  declare rows?: unknown;

  /** True when the call got a 401 and the cookies could not be renewed because the server did not answer (not because they were refused). */
  renewalFailed = false;

  /** True when the answer had no JSON body. The API always answers with JSON, so this is the proxy's own error page (it cannot reach the API). */
  plainBody = false;
}

/** How long the session check waits for the API before it counts as "not answering". A GET, so giving up is safe. */
export const SESSION_CHECK_TIMEOUT_MS = 10_000;

/** The answers that mean "the server is slow or down" (a failed fetch is status 0, the proxy answers 502 or 504). */
const SERVER_UNAVAILABLE_STATUSES = [0, 502, 503, 504];
export function isServerUnavailable(e: unknown): boolean {
  if (!(e instanceof ApiError)) return false;
  // The Next.js proxy answers a plain 500 ("Internal Server Error") when the API hangs up or is paused.
  return SERVER_UNAVAILABLE_STATUSES.includes(e.status) || (e.status === 500 && e.plainBody);
}

const SESSION_ENDED = "bs23:session-ended";

/**
 * Tells the app the session is over: the API refused the access token and the refresh token too (the person signed
 * out elsewhere, the session was ended, the account was archived). The shell listens and sends the person to /login.
 * A network or server failure during the refresh does not end the session.
 */
export function onSessionEnded(listener: () => void) {
  window.addEventListener(SESSION_ENDED, listener);
  return () => window.removeEventListener(SESSION_ENDED, listener);
}

type Options = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** false for public routes such as login (no Authorization header, no refresh retry). */
  auth?: boolean;
  /** A multipart upload (e.g. the profile photo). The browser sets the Content-Type boundary itself. */
  form?: FormData;
  /** Keep the top-level `rows` list of an error body on `ApiError.rows`. Off for every call but the user upload, so no other call gets a new field. */
  keepRows?: boolean;
  /** Give up waiting after this many ms (counts as "cannot reach the server"). Only for safe GET calls: never for a refresh or a write. */
  timeoutMs?: number;
};

async function send(path: string, options: Options) {
  const headers: Record<string, string> = { ...CSRF_HEADER };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const controller = options.timeoutMs ? new AbortController() : undefined;
  const timer = controller && setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    return await fetch(`${BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      credentials: "include",
      body: options.form ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
      signal: controller?.signal,
    });
  } catch {
    throw new ApiError("Cannot reach the server. Is the API running?", 0);
  } finally {
    clearTimeout(timer);
  }
}

/** retry: there are new tokens. ended: the API refused the refresh token. unavailable: it could not answer. */
type RefreshResult = "retry" | "ended" | "unavailable";

// The API rotates the refresh token on every refresh. A token used again after the 30-second grace window ends every
// session of the account (the grace only covers an answer that was lost on its way). So only one refresh may run at a
// time. `refreshing` covers the calls of this tab, the Web Lock covers the other tabs.
let refreshing: Promise<RefreshResult> | null = null;

// Web Locks exist only in a secure context (https, or localhost). Without them only this tab is covered.
async function withTabLock<T>(task: () => Promise<T>): Promise<T> {
  if (!navigator.locks) return task();
  return navigator.locks.request(REFRESH_LOCK, task);
}

function lastRefreshedAt(): number {
  try {
    return Number(window.localStorage.getItem(REFRESHED_AT_KEY)) || 0;
  } catch {
    return 0;
  }
}

async function refreshOnce(requestStartedAt: number): Promise<RefreshResult> {
  // Read inside the lock: another tab may have renewed the cookies while this one waited, and the new cookies are shared.
  if (lastRefreshedAt() >= requestStartedAt) return "retry";

  const res = await send("/auth/refresh", { method: "POST", body: {} });
  if ([400, 401, 403].includes(res.status)) return "ended";
  if (!res.ok) return "unavailable";
  try {
    window.localStorage.setItem(REFRESHED_AT_KEY, String(Date.now()));
  } catch {
    /* only the other tabs lose the shortcut */
  }
  return "retry";
}

function refreshTokens(requestStartedAt: number): Promise<RefreshResult> {
  refreshing ??= withTabLock(() => refreshOnce(requestStartedAt))
    .catch((): RefreshResult => "unavailable")
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

type ErrorFields = { message?: string | string[]; code?: string; details?: Record<string, unknown> };

async function toError(res: Response, keepRows = false): Promise<ApiError> {
  let message = `Request failed (${res.status}).`;
  let fields: ErrorFields = {};
  let plainBody = false;
  let rows: unknown;
  try {
    const body = (await res.json()) as ErrorFields & { error?: ErrorFields | string; rows?: unknown };
    if (keepRows) rows = body.rows;
    // Two shapes: Nest's { message, code } and some modules' { error: { code, message, details } }.
    fields = body.error && typeof body.error === "object" ? body.error : body;
    if (Array.isArray(fields.message)) message = fields.message.join(" ");
    else if (fields.message) message = fields.message;
  } catch {
    plainBody = true; // the body was not JSON: keep the generic message
  }
  const error = new ApiError(message, res.status, fields.code, fields.details);
  error.plainBody = plainBody;
  if (rows !== undefined) error.rows = rows;
  return error;
}

async function call(path: string, options: Options): Promise<Response> {
  const auth = options.auth !== false;
  const startedAt = Date.now();
  let res = await send(path, options);
  // A 401 can also refuse this one request (e.g. "Current password is incorrect."), so the session
  // is over only when the API refuses the refresh cookie too.
  let sessionOver = false;
  let renewalFailed = false;

  if (res.status === 401 && auth) {
    const result = await refreshTokens(startedAt);
    if (result === "retry") res = await send(path, options);
    else {
      sessionOver = result === "ended";
      renewalFailed = result === "unavailable";
    }
  }
  if (!res.ok) {
    if (sessionOver) {
      markSignedOut();
      window.dispatchEvent(new Event(SESSION_ENDED)); // the shell sends the person to /login
    }
    const error = await toError(res, options.keepRows);
    error.renewalFailed = renewalFailed;
    throw error;
  }
  if (auth) markSignedIn();
  return res;
}

/** Resolves to undefined when the answer has no body (e.g. a 204). */
export async function request<T>(path: string, options: Options = {}): Promise<T> {
  const text = await (await call(path, options)).text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** For a protected file. The bytes are fetched here with the cookies and shown from an object URL. */
export async function requestBlob(path: string): Promise<Blob> {
  return (await call(path, {})).blob();
}
