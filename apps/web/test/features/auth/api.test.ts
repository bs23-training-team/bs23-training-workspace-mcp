import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The auth api runs in the browser. These tests give it the few browser objects it uses, a fake fetch and fake timers.
type Answer = Response | "network-error";

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const meOk = () => json(200, { user: { id: "u1", name: "Rana", email: "rana@bs23.test", role: "USER", workspaceId: "w1", mustChangePassword: false } });

function setup(answers: Answer[]) {
  const urls: string[] = [];
  const queue = [...answers];
  vi.stubGlobal("window", { localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, dispatchEvent: () => true, addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal("navigator", {}); // no Web Locks: only this tab is covered
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      const next = queue.shift() ?? json(500);
      if (next === "network-error") throw new TypeError("fetch failed");
      return next;
    }),
  );
  return { urls };
}

/**
 * The shell reads the answer with the hook `useApiSession`. Here the two React hooks it uses are replaced, so the hook can be called as a plain
 * function: it returns the answer of the moment, and does not start the check by itself.
 */
async function load() {
  vi.doMock("react", async (importOriginal) => ({
    ...(await importOriginal<typeof import("react")>()),
    useSyncExternalStore: (_watch: unknown, read: () => unknown) => read(),
    useEffect: () => undefined,
  }));
  return import("@/features/auth/api");
}

afterEach(() => {
  vi.doUnmock("react");
});

describe("restoreSession", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("a server error is 'unavailable', not signed out, and the next check signs the person in", async () => {
    const { urls } = setup([json(503), meOk()]);
    const auth = await load();
    await auth.restoreSession();
    expect(auth.useApiSession()).toBe("unavailable");
    await vi.advanceTimersByTimeAsync(auth.SESSION_RETRY_MS);
    expect(auth.useApiSession()).toBe("signed-in");
    expect(urls).toEqual(["/api/auth/me", "/api/auth/me"]);
  });

  it("a 401 whose renewal is refused signs the person out, and nothing is retried", async () => {
    const { urls } = setup([json(401), json(401)]);
    const auth = await load();
    await auth.restoreSession();
    expect(auth.useApiSession()).toBe("signed-out");
    expect(urls).toEqual(["/api/auth/me", "/api/auth/refresh"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a 403 on the session check signs the person out", async () => {
    setup([json(403)]);
    const auth = await load();
    await auth.restoreSession();
    expect(auth.useApiSession()).toBe("signed-out");
  });

  it("a 401 whose renewal could not be answered (502) is 'unavailable', not signed out", async () => {
    setup([json(401), json(502)]);
    const auth = await load();
    await auth.restoreSession();
    expect(auth.useApiSession()).toBe("unavailable");
  });

  it("a network error is 'unavailable', then the next check signs the person in", async () => {
    setup(["network-error", meOk()]);
    const auth = await load();
    await auth.restoreSession();
    expect(auth.useApiSession()).toBe("unavailable");
    await vi.advanceTimersByTimeAsync(auth.SESSION_RETRY_MS);
    expect(auth.useApiSession()).toBe("signed-in");
  });

  it("a 502 or 504 from the proxy is 'unavailable'", async () => {
    for (const status of [502, 504]) {
      vi.resetModules();
      setup([json(status)]);
      const auth = await load();
      await auth.restoreSession();
      expect(auth.useApiSession()).toBe("unavailable");
      vi.clearAllTimers();
    }
  });

  it("stops after SESSION_RETRY_LIMIT tries and stays 'unavailable' (never an endless loop)", async () => {
    const { urls } = setup([]); // every answer is a 500
    const auth = await load();
    await auth.restoreSession();
    await vi.advanceTimersByTimeAsync(auth.SESSION_RETRY_MS * (auth.SESSION_RETRY_LIMIT + 5));
    expect(urls).toHaveLength(1 + auth.SESSION_RETRY_LIMIT);
    expect(auth.useApiSession()).toBe("unavailable");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("'Try again' starts a new round of checks and signs the person in when the server is back", async () => {
    const answers: Answer[] = Array.from({ length: 1 + 15 }, () => json(500));
    const { urls } = setup([...answers, meOk()]);
    const auth = await load();
    await auth.restoreSession();
    await vi.advanceTimersByTimeAsync(auth.SESSION_RETRY_MS * 20);
    expect(auth.useApiSession()).toBe("unavailable");
    await auth.retrySession();
    expect(auth.useApiSession()).toBe("signed-in");
    expect(urls).toHaveLength(1 + auth.SESSION_RETRY_LIMIT + 1);
  });

  it("the session check gives up waiting after SESSION_CHECK_TIMEOUT_MS and counts as 'unavailable'", async () => {
    const urls: string[] = [];
    vi.stubGlobal("window", { localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, dispatchEvent: () => true, addEventListener: () => undefined, removeEventListener: () => undefined });
    vi.stubGlobal("navigator", {});
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        urls.push(url);
        return new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      }),
    );
    const auth = await load();
    const { SESSION_CHECK_TIMEOUT_MS } = await import("@/lib/api-client");
    const asked = auth.restoreSession();
    await vi.advanceTimersByTimeAsync(SESSION_CHECK_TIMEOUT_MS);
    await asked;
    expect(auth.useApiSession()).toBe("unavailable");
  });
});

describe("a refresh whose answer was lost", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("is 'unavailable', not signed out; the retry sends a refresh again and signs the person in", async () => {
    // me 401, refresh answer lost, (4 s) me 401, refresh 200 (the API accepts the previous token inside its grace window), me 200
    const { urls } = setup([json(401), "network-error", json(401), json(200), meOk()]);
    const auth = await load();
    await auth.restoreSession();
    expect(auth.useApiSession()).toBe("unavailable");
    await vi.advanceTimersByTimeAsync(auth.SESSION_RETRY_MS);
    expect(auth.useApiSession()).toBe("signed-in");
    expect(urls).toEqual(["/api/auth/me", "/api/auth/refresh", "/api/auth/me", "/api/auth/refresh", "/api/auth/me"]);
  });

  it("two lost answers in a row still end with the person signed in, never signed out", async () => {
    setup([json(401), "network-error", json(401), "network-error", json(401), json(200), meOk()]);
    const auth = await load();
    await auth.restoreSession();
    await vi.advanceTimersByTimeAsync(auth.SESSION_RETRY_MS);
    expect(auth.useApiSession()).toBe("unavailable");
    await vi.advanceTimersByTimeAsync(auth.SESSION_RETRY_MS);
    expect(auth.useApiSession()).toBe("signed-in");
  });
});

describe("login when the server is not answering", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("says the server is starting and asks the person to press Sign in again (502, 503, 504, network)", async () => {
    const proxyError = new Response("Internal Server Error", { status: 500 }); // what the Next.js proxy answers when the API hangs up
    for (const answer of [json(502), json(503), json(504), proxyError, "network-error" as const]) {
      vi.resetModules();
      setup([answer]);
      const auth = await load();
      const result = await auth.login("pm001@bs23.test", "secret", true);
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining(auth.SERVER_STARTING_TEXT) });
      expect(result).toMatchObject({ error: expect.stringContaining("press Sign in again") });
    }
  });

  it("keeps the API's own message for a real API error, even a 500 with a JSON body", async () => {
    setup([json(500, { message: "Something broke." })]);
    const auth = await load();
    expect(await auth.login("pm001@bs23.test", "secret", true)).toEqual({ ok: false, error: "Something broke." });
  });

  it("keeps the API's own message for a refusal (wrong password)", async () => {
    setup([json(401, { message: "Invalid credentials." })]);
    const auth = await load();
    const result = await auth.login("pm001@bs23.test", "wrong", true);
    expect(result).toEqual({ ok: false, error: "Invalid credentials." });
  });
});
