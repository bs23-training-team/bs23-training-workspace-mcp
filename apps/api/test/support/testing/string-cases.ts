/**
 * Inputs for tests that compare a rewritten text check with the regular expression it replaced.
 * Nothing here is random: the same cases run every time, so a failure can be repeated.
 */

/** Every string over `alphabet` with 0 to `maxLength` characters. */
export function allStrings(alphabet: readonly string[], maxLength: number): string[] {
  const all: string[] = [''];
  let layer: string[] = [''];
  for (let length = 1; length <= maxLength; length += 1) {
    layer = layer.flatMap((prefix) => alphabet.map((char) => prefix + char));
    for (const text of layer) all.push(text);
  }
  return all;
}

/** `count` strings of up to `maxLength` characters from `alphabet`, from a fixed seed. */
export function seededStrings(alphabet: readonly string[], count: number, maxLength: number, seed = 20261224): string[] {
  let state = seed >>> 0;
  const next = (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % below;
  };
  return Array.from({ length: count }, () => {
    const length = next(maxLength + 1);
    let text = '';
    for (let i = 0; i < length; i += 1) text += alphabet[next(alphabet.length)] as string;
    return text;
  });
}

/** How many milliseconds `work` takes. */
export function elapsedMs(work: () => unknown): number {
  const started = performance.now();
  work();
  return performance.now() - started;
}

/** The inputs on which the two answers differ (compared as JSON), so one expect covers a whole run and a failure lists the inputs. */
export function differing<T>(inputs: string[], now: (input: string) => T, before: (input: string) => T): string[] {
  return inputs.filter((input) => JSON.stringify(now(input)) !== JSON.stringify(before(input)));
}
