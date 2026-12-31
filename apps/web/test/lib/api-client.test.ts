import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// api-client runs in the browser. These tests give it the few browser objects it uses and a fake fetch.
type Call = { url: string; init: RequestInit };

function setup(answers: (call: Call, index: number) => Response) {
  const calls: Call[] = [];
  const store = new Map<string, string>([["bs23-api-tokens", '{"accessToken":"old","refreshToken":"old"}']]);
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  const events: string[] = [];
  vi.stubGlobal("window", { localStorage, dispatchEvent: (event: Event) => void events.push(event.type), addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("navigator", {}); // no Web Locks: only this tab is covered
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return answers({ url, init }, calls.length - 1);
    }),
  );
  return { calls, store, events };
}

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const headersOf = (call: Call) => call.init.headers as Record<string, string>;

describe("api-client with HttpOnly cookies", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("deletes the old localStorage keys of the mock era on load and keeps the ones still in use", async () => {
    const { store } = setup(() => json(200, { ok: true }));
    const { LEGACY_STORAGE_KEYS } = await import("@/lib/legacy-storage");
    for (const key of LEGACY_STORAGE_KEYS) store.set(key, "old");
    store.set("bs23-api-refreshed-at", "1");
    store.set("bs23:assessment-notices:read:PM001", "[]");
    await import("@/lib/api-client");
    expect(LEGACY_STORAGE_KEYS).toHaveLength(11);
    for (const key of LEGACY_STORAGE_KEYS) expect(store.has(key)).toBe(false);
    expect(store.has("bs23-api-refreshed-at")).toBe(true);
    expect(store.has("bs23:assessment-notices:read:PM001")).toBe(true);
  });

  it("deletes the old localStorage tokens on load and never writes a token", async () => {
    const { store } = setup(() => json(200, { ok: true }));
    const { request } = await import("@/lib/api-client");
    expect(store.has("bs23-api-tokens")).toBe(false);
    await request("/auth/me");
    expect([...store.keys()].every((key) => !key.includes("token"))).toBe(true);
  });

  it("calls /api on this site with cookies, the CSRF header and no Authorization header", async () => {
    const { calls } = setup(() => json(200, { ok: true }));
    const { request } = await import("@/lib/api-client");
    await request("/learning/roadmap", { method: "POST", body: { a: 1 } });
    expect(calls[0]!.url).toBe("/api/learning/roadmap");
    expect(calls[0]!.init.credentials).toBe("include");
    expect(headersOf(calls[0]!)["X-Requested-With"]).toBe("bs23-web");
    expect(headersOf(calls[0]!).Authorization).toBeUndefined();
  });

  it("renews the cookies once on a 401 and repeats the call", async () => {
    const { calls } = setup((call, index) => (index === 0 ? json(401) : json(200, { done: call.url })));
    const { request, hasSession } = await import("@/lib/api-client");
    await expect(request("/auth/me")).resolves.toEqual({ done: "/api/auth/me" });
    expect(calls.map((c) => c.url)).toEqual(["/api/auth/me", "/api/auth/refresh", "/api/auth/me"]);
    expect(calls[1]!.init.method).toBe("POST");
    expect(hasSession()).toBe(true);
  });

  it("ends the session when the refresh is refused, and tells the shell", async () => {
    const { events } = setup(() => json(401, { message: "no" }));
    const { request, hasSession, markSignedIn } = await import("@/lib/api-client");
    markSignedIn();
    await expect(request("/auth/me")).rejects.toMatchObject({ status: 401 });
    expect(hasSession()).toBe(false);
    expect(events).toContain("bs23:session-ended");
  });

  it("does not end the session when the refresh could not be answered (a server error)", async () => {
    const { events } = setup((_call, index) => (index === 0 ? json(401) : json(503)));
    const { request, markSignedIn, hasSession } = await import("@/lib/api-client");
    markSignedIn();
    await expect(request("/auth/me")).rejects.toMatchObject({ status: 401 });
    expect(hasSession()).toBe(true);
    expect(events).toHaveLength(0);
  });

  it("a public call (login) is not refreshed on a 401", async () => {
    const { calls } = setup(() => json(401, { message: "Invalid credentials." }));
    const { request } = await import("@/lib/api-client");
    await expect(request("/auth/login", { method: "POST", auth: false, body: {} })).rejects.toThrow("Invalid credentials.");
    expect(calls).toHaveLength(1);
  });

  it("skips its own refresh when another tab renewed the cookies after this request started", async () => {
    const { calls, store } = setup((_call, index) => (index === 0 ? json(401) : json(200, { ok: true })));
    const { request } = await import("@/lib/api-client");
    const first = request("/auth/me");
    store.set("bs23-api-refreshed-at", String(Date.now() + 5)); // another tab finished a refresh meanwhile
    await first;
    expect(calls.map((c) => c.url)).toEqual(["/api/auth/me", "/api/auth/me"]);
  });

  it("a refresh whose answer was lost keeps the session, and the next call refreshes again (the API accepts the previous token for 30 seconds)", async () => {
    let refreshes = 0;
    const { calls, events } = setup((call) => {
      if (call.url === "/api/auth/refresh") {
        refreshes += 1;
        if (refreshes === 1) throw new TypeError("fetch failed"); // the answer never arrived
        return json(200, {});
      }
      return refreshes < 2 ? json(401) : json(200, { done: true });
    });
    const { request, markSignedIn, hasSession } = await import("@/lib/api-client");
    markSignedIn();
    await expect(request("/auth/me")).rejects.toMatchObject({ status: 401 });
    expect(hasSession()).toBe(true);
    expect(events).toHaveLength(0);
    await expect(request("/auth/me")).resolves.toEqual({ done: true });
    expect(calls.filter((c) => c.url === "/api/auth/refresh")).toHaveLength(2);
  });

  it("with Web Locks, concurrent calls share one refresh and it runs inside the bs23-api-refresh lock", async () => {
    let refreshed = false;
    const { calls } = setup((call) => {
      if (call.url === "/api/auth/refresh") {
        refreshed = true;
        return json(200, {});
      }
      return refreshed ? json(200, { ok: true }) : json(401);
    });
    const held: string[] = [];
    vi.stubGlobal("navigator", {
      locks: {
        request: async (name: string, task: () => Promise<unknown>) => {
          held.push(name);
          return task();
        },
      },
    });
    const { request } = await import("@/lib/api-client");
    await Promise.all([request("/auth/me"), request("/auth/sessions")]);
    expect(calls.filter((c) => c.url === "/api/auth/refresh")).toHaveLength(1);
    expect(held).toEqual(["bs23-api-refresh"]);
  });

  describe("the rows of an error answer (the 400 of the user upload)", () => {
    const rejected = { statusCode: 400, error: "Bad Request", message: "Some rows still have problems.", rows: [{ rowNumber: 3, errors: [{ field: "email", message: "Enter a valid email address." }] }] };

    it("a call that asks with keepRows gets the rows of the body on the error", async () => {
      setup(() => json(400, rejected));
      const { request, ApiError } = await import("@/lib/api-client");
      const error = await request("/auth/accounts/imports", { method: "POST", body: { rows: [] }, keepRows: true }).catch((e) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 400, message: "Some rows still have problems.", rows: rejected.rows });
    });

    it("every other call gets the error it got before: no rows, not even the property", async () => {
      setup(() => json(400, rejected));
      const { request } = await import("@/lib/api-client");
      const error = (await request("/auth/accounts/trainees", { method: "POST", body: {} }).catch((e) => e)) as object;
      expect(error).toMatchObject({ status: 400, message: "Some rows still have problems.", details: undefined, code: undefined });
      expect("rows" in error).toBe(false);
      expect(Object.keys(error).sort()).toEqual(["code", "details", "name", "plainBody", "renewalFailed", "status"]);
    });

    it("keepRows on a body with no rows (a 409) adds nothing", async () => {
      setup(() => json(409, { statusCode: 409, message: "Row 3: Email is already used by another account. The data changed while saving, so nothing was saved. Check the file again." }));
      const { request } = await import("@/lib/api-client");
      const error = (await request("/auth/accounts/imports", { method: "POST", body: {}, keepRows: true }).catch((e) => e)) as { status: number };
      expect(error.status).toBe(409);
      expect("rows" in error).toBe(false);
    });

    it("a multipart call sends the form as it is, with no JSON content type, and keeps the CSRF header", async () => {
      const { calls } = setup(() => json(200, { ok: true }));
      const { request } = await import("@/lib/api-client");
      const form = new FormData();
      form.append("file", new File(["Employee ID\nBS1001\n"], "users.csv"));
      await request("/auth/accounts/imports/preview", { method: "POST", form });
      expect(calls[0]!.init.body).toBe(form);
      expect(headersOf(calls[0]!)["Content-Type"]).toBeUndefined();
      expect(headersOf(calls[0]!)["X-Requested-With"]).toBe("bs23-web");
    });
  });
});
