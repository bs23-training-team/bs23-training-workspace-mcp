// Turns the text a PM writes in the Blockers column of the DS sheet into "Teams meeting" events.
// There is no Teams API, so this text is the only source. Pure functions: no database, no clock.
//
// To change what is recognised, edit PHRASES below (one table, one place).

export type BlockerKind = 'NOT_ATTENDED' | 'NOT_ON_TIME' | 'FILE_NOT_UPDATED_ON_TIME';

export interface BlockerEvent {
  kind: BlockerKind;
}

// Pieces used inside the phrases. The text is lower-cased, "n't" is written as " not", and every
// character that is not a letter, a digit or a space is a space, before these are applied.
const DS = '(?:ds|daily (?:sprint|scrum|stand ?up))';
const MEETING = `(?:the )?${DS}(?: meeting| call| session)?`;
const FILE = `(?:the )?${DS} (?:file|sheet)`;
const ON_TIME = '(?:on|in) time';

/** Kinds in priority order. For one cell, NOT_ATTENDED wins over NOT_ON_TIME (see parseBlockerText). */
const PHRASES: ReadonlyArray<{ kind: BlockerKind; patterns: readonly string[] }> = [
  {
    kind: 'NOT_ATTENDED',
    patterns: [
      `did not attend ${MEETING}`, // "did not attend the DS meeting", "didn't attend DS meeting"
      `not attended ${MEETING}`, // "has not attended the DS meeting"
      `absent (?:from|in|at) ${MEETING}`, // "absent from the DS meeting"
      `(?<!not )missed ${MEETING}`, // "missed the DS meeting"
    ],
  },
  {
    kind: 'NOT_ON_TIME',
    patterns: [
      `did not join ${MEETING} ${ON_TIME}`, // "did not join the DS meeting on time"
      `did not join ${MEETING} timely`,
      `joined ${MEETING} late`, // "joined the DS meeting late"
      `late (?:to|for|in|at) ${MEETING}`, // "late to the DS meeting"
      'not timely join', // "not timely join"
      'did not join timely',
    ],
  },
  {
    kind: 'FILE_NOT_UPDATED_ON_TIME',
    patterns: [
      `${FILE} not updated`, // "DS file not updated (on time)"
      `${FILE} was not updated`,
      `did not update ${FILE}`, // "did not update the DS file (on time)"
    ],
  },
];

const COMPILED = PHRASES.map(({ kind, patterns }) => ({
  kind,
  regexes: patterns.map((p) => new RegExp(`\\b${p}\\b`)),
}));

/** Lower case, "didn't" -> "did not", punctuation and hyphens -> spaces. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/n't\b/g, ' not')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SPACE = /\s/;
const isSeparator = (char: string) => char === ';' || char === ',' || char === '.' || char === '\n' || char === '\r';
const isLetter = (char: string | undefined, lower: string) => char !== undefined && (char === lower || char === lower.toUpperCase());

/**
 * Splits a cell like text.split(/[;,.\n\r]+|\s+and\s+/i), with the same pieces for every input. The pattern can take quadratic time on
 * a long run of spaces, so this reads the text once from left to right: at each place a run of separators wins, then spaces + "and" + spaces.
 */
export function splitNotes(text: string): string[] {
  const pieces: string[] = [];
  let pieceStart = 0;
  let at = 0;
  // A run of spaces that is not followed by "and" and a space cannot start a split anywhere inside it, so it is judged once.
  let judgedUntil = 0;
  while (at < text.length) {
    const char = text[at] as string;
    let end = -1;
    if (isSeparator(char)) {
      end = at + 1;
      while (end < text.length && isSeparator(text[end] as string)) end += 1;
    } else if (at >= judgedUntil && SPACE.test(char)) {
      let run = at + 1;
      while (run < text.length && SPACE.test(text[run] as string)) run += 1;
      const andEnd = run + 3;
      if (isLetter(text[run], 'a') && isLetter(text[run + 1], 'n') && isLetter(text[run + 2], 'd') && andEnd < text.length && SPACE.test(text[andEnd] as string)) {
        end = andEnd + 1;
        while (end < text.length && SPACE.test(text[end] as string)) end += 1;
      } else {
        judgedUntil = run;
      }
    }
    if (end === -1) {
      at += 1;
    } else {
      pieces.push(text.slice(pieceStart, at));
      pieceStart = end;
      at = end;
    }
  }
  pieces.push(text.slice(pieceStart));
  return pieces;
}

/** A cell can hold several notes, separated by ; , . a new line or " and ". */
function segments(text: string): string[] {
  return splitNotes(text)
    .map(normalise)
    .filter((s) => s.length > 0);
}

/**
 * One event per distinct kind found in the cell. Text that matches nothing gives [].
 * "did not attend" and "late" never both come out for one cell: a person who did not attend was not late.
 */
export function parseBlockerText(text: string): BlockerEvent[] {
  if (typeof text !== 'string' || text.trim() === '') return [];
  const found = new Set<BlockerKind>();
  for (const segment of segments(text)) {
    for (const { kind, regexes } of COMPILED) {
      if (regexes.some((re) => re.test(segment))) found.add(kind);
    }
  }
  if (found.has('NOT_ATTENDED')) found.delete('NOT_ON_TIME');
  return COMPILED.map((c) => c.kind).filter((k) => found.has(k)).map((kind) => ({ kind }));
}
