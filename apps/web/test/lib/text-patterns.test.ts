import { describe, expect, it } from "vitest";
import { agentHelpSteps } from "@/features/ai-tasks/task-state";
import { mcpAddCommand } from "@/features/mcp/mcp-command";
import { isEmail, trimTrailingSlashes } from "@/lib/utils";

/** The patterns these helpers replaced. They stay here as the reference: old and new must agree for every input. */
const LEGACY_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const legacyTrailingSlashes = (value: string) => value.replace(/\/+$/, "");

/** Every string over `alphabet` with 0 to `maxLength` characters. */
function allStrings(alphabet: string[], maxLength: number): string[] {
  const all = [""];
  let layer = [""];
  for (let length = 1; length <= maxLength; length += 1) {
    layer = layer.flatMap((prefix) => alphabet.map((char) => prefix + char));
    for (const text of layer) all.push(text);
  }
  return all;
}

/** Fixed-seed pseudo-random strings, so a failure can be repeated. */
function seededStrings(alphabet: string[], count: number, maxLength: number): string[] {
  let state = 20261224;
  const next = (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % below;
  };
  return Array.from({ length: count }, () => {
    let text = "";
    for (let i = next(maxLength + 1); i > 0; i -= 1) text += alphabet[next(alphabet.length)];
    return text;
  });
}

/** The inputs on which the two answers differ (compared as JSON), so one expect covers a whole run. */
function differing<T>(inputs: string[], now: (input: string) => T, before: (input: string) => T): string[] {
  return inputs.filter((input) => JSON.stringify(now(input)) !== JSON.stringify(before(input)));
}

const elapsedMs = (work: () => unknown) => {
  const started = performance.now();
  work();
  return performance.now() - started;
};

describe("trimTrailingSlashes", () => {
  it.each([
    ["", ""],
    ["/", ""],
    ["http://localhost:4000", "http://localhost:4000"],
    ["http://localhost:4000/", "http://localhost:4000"],
    ["https://api.example.test///", "https://api.example.test"],
    ["/a/", "/a"],
    ["a/\n", "a/\n"],
  ])("%j -> %j", (value, expected) => {
    expect(trimTrailingSlashes(value)).toBe(expected);
    expect(legacyTrailingSlashes(value)).toBe(expected);
  });

  it("answers like the old pattern for every short text of slashes, letters and spaces", () => {
    expect(differing(allStrings(["/", "a", " ", "\n"], 8), (value) => trimTrailingSlashes(value), (value) => legacyTrailingSlashes(value))).toEqual([]);
  });

  it("finishes 100,000 slashes in under 1000 ms", () => {
    const hostile = "/".repeat(100_000) + "a";
    expect(elapsedMs(() => trimTrailingSlashes(hostile))).toBeLessThan(1000);
    expect(trimTrailingSlashes(hostile)).toBe(hostile);
  });

  it("the places that show the API address keep dropping the slashes at its end", () => {
    expect(agentHelpSteps("http://localhost:4000//")[1]).toContain("bs23-pilot http://localhost:4000/mcp --header");
    expect(mcpAddCommand("http://localhost:4000/", "t")).toContain("bs23 http://localhost:4000/mcp --header");
  });
});

describe("isEmail", () => {
  it.each([
    ["name@company.com", true],
    ["a@b.c", true],
    ["a@b.c.d", true],
    ["a@.b.c", true],
    ["a@b..c", true],
    ["", false],
    ["a", false],
    ["@b.c", false],
    ["a@", false],
    ["a@b", false],
    ["a@b.", false],
    ["a@.c", false],
    ["a@@b.c", false],
    ["a@b@c.d", false],
    ["a b@c.d", false],
    ["a@b.c ", false],
    ["a@b.c\n", false],
    ["a@b.c\u00a0", false],
  ])("%j -> %j", (value, expected) => {
    expect(isEmail(value)).toBe(expected);
    expect(LEGACY_EMAIL.test(value)).toBe(expected);
  });

  it("answers like the old pattern for every short text made of the characters that matter", () => {
    expect(differing(allStrings(["a", "@", ".", " ", "\n", "\u00a0"], 7), (value) => isEmail(value), (value) => LEGACY_EMAIL.test(value))).toEqual([]);
  });

  it("answers like the old pattern for 20000 longer pseudo-random texts", () => {
    expect(differing(seededStrings(["a", "b", "@", ".", ".", " ", "é", "co", "\t"], 20000, 25), (value) => isEmail(value), (value) => LEGACY_EMAIL.test(value))).toEqual([]);
  });

  it("finishes a 100,000-character hostile address in under 1000 ms", () => {
    for (const value of ["a@" + ".".repeat(100_000) + " ", "a@" + "b".repeat(100_000), "a@b" + ".".repeat(100_000), "a".repeat(100_000), "@".repeat(100_000)]) {
      expect(elapsedMs(() => isEmail(value))).toBeLessThan(1000);
    }
  });
});
