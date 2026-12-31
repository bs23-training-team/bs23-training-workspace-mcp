/**
 * The one place that cleans the free text of the Skill Assessment intake ("Other" answers and the project skills).
 * The text is untrusted: it is data about the person, never an instruction. A value that does not pass is dropped, never repaired by guessing.
 */

/** A skill, interest, role or project skill is at most this many characters. A longer one is dropped, not cut. */
export const MAX_ITEM_LENGTH = 60;
/** At most this many items are kept from one answer, so a long old answer cannot grow the plan. */
export const MAX_ITEMS = 30;
/** The server limit for a new free-text answer (the web already limits it to 500). */
export const MAX_INTAKE_TEXT_LENGTH = 500;

// Letters of any language (with their combining marks), digits, spaces and . + # / - _ & ( ).
const allowed = /^[\p{L}\p{M}\p{N} .+#/\-_&()]+$/u;
const hasLetterOrDigit = /[\p{L}\p{N}]/u;
// Control and invisible format characters (zero-width spaces, bidi marks) are removed, not turned into spaces.
const invisible = /[\p{Cc}\p{Cf}]/gu;
const separators = /[,;\n\r\u2028\u2029]+/;

/** The form two names are compared in: Unicode-folded, lower case, one space between words. */
export function itemKey(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function cleanItem(raw: string): string | null {
  // A tab or a line break inside an item is a space; other control characters disappear.
  const spaced = raw.replace(/[\t\v\f]/g, ' ').replace(invisible, '');
  const item = spaced.replace(/\s+/g, ' ').trim();
  if (!item || item.length > MAX_ITEM_LENGTH) return null;
  if (!allowed.test(item) || !hasLetterOrDigit.test(item)) return null;
  if (itemKey(item) === 'other') return null;
  return item;
}

/**
 * Splits on comma, semicolon and new line, cleans every part and removes repeats (case-insensitive, first spelling kept).
 * `exclude` are names that are already taken (for example the predefined skills): a part that equals one of them is dropped too.
 */
export function cleanIntakeList(raw: unknown, exclude: Iterable<string> = []): string[] {
  if (typeof raw !== 'string') return [];
  const seen = new Set<string>();
  for (const name of exclude) seen.add(itemKey(name));
  const items: string[] = [];
  for (const part of raw.split(separators)) {
    const item = cleanItem(part);
    if (!item) continue;
    const key = itemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length === MAX_ITEMS) break;
  }
  return items;
}
