"use client";

// The data-loading hook of the sprint module.
//
// The API is asynchronous, so every sprint screen shows three states: loading, error (with the
// API's own message) and data. This hook is the one place that pattern lives.
//
// The loader and the fallback message are kept in refs, so the inline arrow function a caller
// passes does not have to be memoised: only `deps` decides when the request runs again.

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api-client";

/** The message to show for a failed call: the API's own message when it gave one. */
export function sprintErrorMessage(error: unknown, fallback = "Something went wrong. Try again."): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

/**
 * Loads data once and whenever `deps` change.
 *
 * **The deps and the reload are two different things.** `deps` say *what* is loaded: the team,
 * the week, the day. A change of the deps is a change of the subject, so the data of the old
 * subject is hidden at once and the screen shows its loading state until the new answer is
 * there. A `reload()` asks for the *same* subject again, so the data that is on screen stays
 * on screen while the new answer is fetched. Without this the screen flashes its whole
 * loading state after every save.
 *
 * **Stale answers are dropped.** The state carries the deps it belongs to, and only the state
 * of the current deps is shown. So switching teams cannot leave the previous team's week or
 * sheet on screen, and an answer that arrives after the deps changed is ignored instead of
 * overwriting the newer data.
 *
 * `reload()` returns a promise that resolves when the answer has arrived, so a screen can
 * `await` it and then read the fresh data. The promise always settles: a reload that is
 * superseded by a newer one, or whose subject is left behind, is released instead of waiting
 * for an answer that never comes.
 *
 * **The deps should be primitives.** They are compared through `String()`, so an object would
 * always be the same text ("[object Object]") and a change of it would not be noticed.
 *
 * The state is only ever set from inside a promise continuation, never synchronously in the
 * effect body: React's `set-state-in-effect` rule is right that setting state synchronously in
 * an effect causes an extra render pass, and the request has not answered yet at that point.
 */
export function useSprintData<T>(loader: () => Promise<T>, fallbackMessage: string, ...deps: unknown[]) {
  // The attempt counter makes `reload()` ask again without changing the deps.
  const [attempt, setAttempt] = useState(0);
  // The state of the last answer: which deps it belongs to, and what it said.
  const [state, setState] = useState<{ depsKey: string; data?: T; error?: string } | null>(null);

  const loaderRef = useRef(loader);
  const messageRef = useRef(fallbackMessage);
  /**
   * The promise of the request that is running for a subject, so `reload()` can wait for the
   * answer it asked for. There is one entry per subject: a newer reload of the same subject
   * takes the place of the older one and releases it, so no promise stays pending.
   */
  const requestsRef = useRef(new Map<string, { promise: Promise<void>; resolve: () => void }>());

  // The refs are updated in an effect, so no ref is written during render.
  useEffect(() => {
    loaderRef.current = loader;
    messageRef.current = fallbackMessage;
  });

  // The key of the subject that is loaded. The deps are joined into a string, so a change of
  // team, week or day is a change of the key.
  //
  // The joined string is computed on every render (the deps array is a new reference each
  // time), so the key is a plain string and not a memoised value: the effect below depends on
  // it, and a memoised value would need the deps array itself as a dependency.
  const depsKey = deps.map((d) => String(d)).join("|");

  useEffect(() => {
    // The load is started in a microtask, so no state is set synchronously in the effect body.
    let active = true;
    const request = Promise.resolve().then(() =>
      loaderRef.current()
        .then((data) => {
          if (active) setState({ depsKey, data });
        })
        .catch((e: unknown) => {
          // The data that is on screen is kept: a failed reload is an error next to the
          // screen, not a reason to empty it.
          if (active) {
            setState((old) => ({
              depsKey,
              data: old?.depsKey === depsKey ? old.data : undefined,
              error: sprintErrorMessage(e, messageRef.current),
            }));
          }
        }),
    );
    // The promise of this request is released when the answer has arrived.
    const entry = requestsRef.current.get(depsKey);
    if (entry) {
      void request.then(() => entry.resolve(), () => entry.resolve());
    }
    // The requests of the other subjects are not needed any more: they belong to a team or a
    // week that is gone. They are released first, so nobody waits for an answer that is never
    // going to come.
    for (const [key, other] of requestsRef.current) {
      if (key !== depsKey) {
        other.resolve();
        requestsRef.current.delete(key);
      }
    }
    // `active` becomes false when the deps change or the screen unmounts, so an answer that
    // arrives late is dropped instead of replacing the newer data. The promise of this request
    // is released as well: the screen is gone, so nobody is waiting for the answer.
    return () => {
      active = false;
      if (entry) entry.resolve();
    };
    // The attempt is a dependency too: it is the reload that asks for a new request.
  }, [depsKey, attempt]);

  const reload = useCallback(async () => {
    // The attempt changes, so the effect above starts a new request on the next render.
    //
    // The promise of that request is created here, before the render, so the caller waits for
    // the answer of the request it asked for. A reload that comes before the render of the
    // previous one takes its place and releases it: the caller of the older reload is not left
    // waiting for an answer that will never arrive.
    let entry = requestsRef.current.get(depsKey);
    if (entry) {
      // The request that is running for this subject is superseded by this one: the caller of
      // the older reload is released, so it is not left waiting for an answer that will never
      // arrive.
      entry.resolve();
    }
    let release = () => {};
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    entry = { promise, resolve: release };
    requestsRef.current.set(depsKey, entry);
    setAttempt((n) => n + 1);
    await entry.promise;
  }, [depsKey]);

  // The data that is shown. It belongs to the current subject: after a change of team or week
  // the data of the old subject is hidden at once, and the screen waits for the new answer.
  // A `reload()` of the same subject keeps the data on screen while the new answer is fetched.
  const current = state && state.depsKey === depsKey ? state : null;
  return {
    data: (current?.data ?? null) as T | null,
    // The screen waits only when it has nothing to show for this subject. A reload keeps the
    // data, so the screen does not flash its loading state.
    loading: current === null,
    error: current?.error ?? null,
    reload,
  };
}
