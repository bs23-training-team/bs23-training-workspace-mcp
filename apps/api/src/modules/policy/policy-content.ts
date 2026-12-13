import { POLICY_CONTENT_SCHEMA_VERSION, type PolicyBlock, type PolicyContent } from '@bs23/contracts';

// Plain text only. No HTML is stored or rendered; the web shows text as React text nodes.
const MAX_SECTIONS = 500;
const MAX_BLOCKS_PER_SECTION = 500;
const MAX_ITEMS_PER_LIST = 500;
const MAX_TEXT_LENGTH = 20_000;
export const MAX_HEADING_LENGTH = 300;
export const MAX_TITLE_LENGTH = 200;

// A line break and the spaces around it. Same matches as /\s*\n\s*/g; it can only start where the previous character is
// not white space, so a long run of spaces without a line break is not scanned again from every position.
export const LINE_BREAK_RUN = /(?<!\s)\s*\n\s*/g;
const SECTION_ID = /^[A-Za-z0-9_-]{1,64}$/;
// Control characters other than tab and newline never belong in policy text.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export class PolicyContentError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join(' '));
    this.name = 'PolicyContentError';
  }
}

export function cleanText(value: string): string {
  return value.replace(CONTROL_CHARS, '').replace(/\r\n?/g, '\n').trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textField(value: unknown, label: string, max: number, problems: string[]): string {
  if (typeof value !== 'string') {
    problems.push(`${label} must be text.`);
    return '';
  }
  const text = cleanText(value);
  if (text === '') problems.push(`${label} must not be empty.`);
  if (text.length > max) problems.push(`${label} is longer than ${max} characters.`);
  return text;
}

export function validateTitle(value: unknown): string {
  const problems: string[] = [];
  const title = textField(value, 'The title', MAX_TITLE_LENGTH, problems);
  if (problems.length > 0) throw new PolicyContentError(problems);
  return title.replace(LINE_BREAK_RUN, ' ');
}

/**
 * Checks content sent by a client or built by the extractor and returns a clean copy.
 * Only known fields are copied, so unknown keys (and anything that looks like markup
 * support) never reach the database.
 */
export function validatePolicyContent(input: unknown): PolicyContent {
  const problems: string[] = [];
  if (!isRecord(input)) throw new PolicyContentError(['The content must be an object.']);
  if (input['schemaVersion'] !== POLICY_CONTENT_SCHEMA_VERSION) {
    problems.push(`schemaVersion must be ${POLICY_CONTENT_SCHEMA_VERSION}.`);
  }
  const rawSections = input['sections'];
  if (!Array.isArray(rawSections)) {
    throw new PolicyContentError([...problems, 'sections must be a list.']);
  }
  if (rawSections.length > MAX_SECTIONS) problems.push(`A policy can have at most ${MAX_SECTIONS} sections.`);

  const seenIds = new Set<string>();
  const sections = rawSections.slice(0, MAX_SECTIONS).map((raw, s) => {
    const label = `Section ${s + 1}`;
    if (!isRecord(raw)) {
      problems.push(`${label} must be an object.`);
      return { id: `invalid-${s}`, blocks: [] as PolicyBlock[] };
    }
    const id = raw['id'];
    if (typeof id !== 'string' || !SECTION_ID.test(id)) {
      problems.push(`${label} needs an id of 1 to 64 letters, digits, "-" or "_".`);
    } else if (seenIds.has(id)) {
      problems.push(`${label} repeats the id "${id}".`);
    } else {
      seenIds.add(id);
    }

    let heading: string | undefined;
    if (raw['heading'] !== undefined) {
      heading = textField(raw['heading'], `${label} heading`, MAX_HEADING_LENGTH, problems).replace(LINE_BREAK_RUN, ' ');
    }

    const rawBlocks = raw['blocks'];
    if (!Array.isArray(rawBlocks)) {
      problems.push(`${label} blocks must be a list.`);
      return { id: String(id), ...(heading !== undefined ? { heading } : {}), blocks: [] as PolicyBlock[] };
    }
    if (rawBlocks.length > MAX_BLOCKS_PER_SECTION) {
      problems.push(`${label} can have at most ${MAX_BLOCKS_PER_SECTION} blocks.`);
    }
    const blocks = rawBlocks.slice(0, MAX_BLOCKS_PER_SECTION).map((block, b): PolicyBlock => {
      const blockLabel = `${label}, block ${b + 1}`;
      if (!isRecord(block)) {
        problems.push(`${blockLabel} must be an object.`);
        return { type: 'paragraph', text: '' };
      }
      switch (block['type']) {
        case 'paragraph':
          return { type: 'paragraph', text: textField(block['text'], `${blockLabel} text`, MAX_TEXT_LENGTH, problems) };
        case 'subheading':
          return {
            type: 'subheading',
            text: textField(block['text'], `${blockLabel} text`, MAX_HEADING_LENGTH, problems).replace(LINE_BREAK_RUN, ' '),
          };
        case 'list': {
          const items = block['items'];
          if (!Array.isArray(items) || items.length === 0) {
            problems.push(`${blockLabel} needs at least one item.`);
            return { type: 'list', items: [] };
          }
          if (items.length > MAX_ITEMS_PER_LIST) problems.push(`${blockLabel} can have at most ${MAX_ITEMS_PER_LIST} items.`);
          return {
            type: 'list',
            items: items
              .slice(0, MAX_ITEMS_PER_LIST)
              .map((item, i) => textField(item, `${blockLabel}, item ${i + 1}`, MAX_TEXT_LENGTH, problems)),
          };
        }
        default:
          problems.push(`${blockLabel} has an unknown type.`);
          return { type: 'paragraph', text: '' };
      }
    });
    return { id: String(id), ...(heading !== undefined ? { heading } : {}), blocks };
  });

  if (problems.length > 0) throw new PolicyContentError(problems.slice(0, 20));
  return { schemaVersion: POLICY_CONTENT_SCHEMA_VERSION, sections };
}
