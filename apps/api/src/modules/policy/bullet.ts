/**
 * Reads the text of a bullet or numbered line of a policy PDF ("- text", "1. text", "(a) text", "• text").
 *
 * This replaces the pattern /^\s*(?:MARKER)\s+(.*\S.*)$/, which can take quadratic time on a long line of spaces. The result is the same
 * for every input: the marker, at least one space, then the rest of the line when it has a visible character and no line break in it.
 * Every step here reads the line once from left to right.
 */
const MARKER = /^\s*(?:[•●▪■◦‣·–—*-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])(?=\s)/;
const SPACE = /\s/;
/** The characters a dot does not match in a regular expression. */
const LINE_BREAK = /[\n\r\u2028\u2029]/;

export function bulletText(line: string): string | null {
  const marker = MARKER.exec(line);
  if (!marker) return null;
  let start = marker[0].length;
  while (start < line.length && SPACE.test(line[start] as string)) start += 1;
  if (start === line.length) return null;
  const text = line.slice(start);
  return LINE_BREAK.test(text) ? null : text;
}
