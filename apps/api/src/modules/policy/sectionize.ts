import { POLICY_CONTENT_SCHEMA_VERSION, type PolicyContent, type PolicySection } from '@bs23/contracts';
import { cleanText, MAX_HEADING_LENGTH } from './policy-content.js';

/**
 * Turns positioned PDF text into policy sections.
 *
 * THIS IS A HEURISTIC. It looks at font size, line spacing and leading markers. It does not
 * understand tables, multi-column pages, text boxes or images: those come out garbled or are
 * lost. That is why a PM reviews and edits every draft before it is published.
 */

export type PdfTextItem = { str: string; x: number; y: number; width: number; size: number };
export type PdfPageText = { pageNumber: number; height: number; items: PdfTextItem[] };

type Line = {
  text: string;
  size: number;
  y: number;
  x: number;
  pageNumber: number;
  /** Distance to the previous line on the same page, null for the first line of a page. */
  gap: number | null;
  nearEdge: boolean;
};

const BULLET = /^\s*(?:[•●▪■◦‣·–—*-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s+(.*\S.*)$/;
const NUMBERED_HEADING = /^\d{1,2}(?:\.\d{1,2}){0,3}\.?\s+\S/;
const PAGE_NUMBER = /^(?:page\s+)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/i;
const LINE_TOLERANCE = 2;

function roundSize(size: number): number {
  return Math.round(size * 2) / 2;
}

/** Groups the items of one page into lines, top to bottom. */
function pageLines(page: PdfPageText): Line[] {
  const items = page.items.filter((item) => item.str.trim() !== '' && item.size > 0);
  const rows: PdfTextItem[][] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.find((r) => Math.abs((r[0] as PdfTextItem).y - item.y) <= LINE_TOLERANCE);
    if (row) row.push(item);
    else rows.push([item]);
  }
  const lines: Line[] = [];
  let previousY: number | null = null;
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let text = '';
    let end = 0;
    for (const item of row) {
      const gap = item.x - end;
      if (text !== '' && gap > item.size * 0.15 && !text.endsWith(' ') && !item.str.startsWith(' ')) text += ' ';
      text += item.str;
      end = item.x + item.width;
    }
    const first = row[0] as PdfTextItem;
    const y = first.y;
    const chars = row.reduce((sum, item) => sum + item.str.length, 0);
    const weighted = row.reduce((sum, item) => sum + item.size * item.str.length, 0) / Math.max(chars, 1);
    lines.push({
      text: text.replace(/\s+/g, ' ').trim(),
      size: roundSize(weighted),
      y,
      x: first.x,
      pageNumber: page.pageNumber,
      gap: previousY === null ? null : previousY - y,
      nearEdge: y > page.height * 0.92 || y < page.height * 0.08,
    });
    previousY = y;
  }
  return lines;
}

/** Page numbers and running headers/footers repeat on many pages; drop them. */
function dropRepeatedEdges(lines: Line[], pageCount: number): Line[] {
  const pagesByText = new Map<string, Set<number>>();
  for (const line of lines) {
    if (!line.nearEdge) continue;
    const key = line.text.replace(/\d+/g, '#').toLowerCase();
    const pages = pagesByText.get(key) ?? new Set<number>();
    pages.add(line.pageNumber);
    pagesByText.set(key, pages);
  }
  const threshold = Math.max(3, Math.ceil(pageCount * 0.5));
  return lines.filter((line) => {
    if (!line.nearEdge) return true;
    if (PAGE_NUMBER.test(line.text)) return false;
    const key = line.text.replace(/\d+/g, '#').toLowerCase();
    return (pagesByText.get(key)?.size ?? 0) < threshold;
  });
}

/** The most common font size, counted by characters, is taken as the body text size. */
function bodySize(lines: Line[]): number {
  const counts = new Map<number, number>();
  for (const line of lines) counts.set(line.size, (counts.get(line.size) ?? 0) + line.text.length);
  let best = 0;
  let bestCount = -1;
  for (const [size, count] of counts) {
    if (count > bestCount) {
      best = size;
      bestCount = count;
    }
  }
  return best;
}

function joinLines(previous: string, next: string): string {
  // "inter-" + "national" is one word split at the line end.
  if (/[a-z]-$/.test(previous) && /^[a-z]/.test(next)) return previous.slice(0, -1) + next;
  return `${previous} ${next}`;
}

export type Sectionized = { title: string | null; content: PolicyContent; characterCount: number };

export function sectionize(pages: PdfPageText[]): Sectionized {
  const all = pages.flatMap(pageLines);
  const lines = dropRepeatedEdges(all, pages.length);
  const characterCount = lines.reduce((sum, line) => sum + line.text.replace(/\s/g, '').length, 0);
  const body = bodySize(lines);

  const isMajor = (line: Line) => line.size >= body * 1.35 && line.text.length <= MAX_HEADING_LENGTH;
  const isMinor = (line: Line) =>
    line.text.length <= 120 &&
    !/[.;:,]$/.test(line.text) &&
    ((line.size >= body * 1.12 && line.size < body * 1.35) ||
      (line.size >= body * 1.05 && NUMBERED_HEADING.test(line.text) && !BULLET.test(line.text)));

  // A title: the single largest line on page 1, when it is clearly bigger than every other heading.
  let title: string | null = null;
  const firstPage = lines.filter((line) => line.pageNumber === (pages[0]?.pageNumber ?? 1));
  const largest = Math.max(0, ...lines.map((line) => line.size));
  const topLines = firstPage.filter((line) => line.size === largest && isMajor(line));
  const headingSizes = lines.filter((line) => isMajor(line) && line.size < largest).map((line) => line.size);
  if (topLines.length === 1 && (headingSizes.length === 0 || largest >= Math.max(...headingSizes) * 1.2)) {
    title = (topLines[0] as Line).text;
  }

  const sections: PolicySection[] = [];
  let current: PolicySection | null = null;
  let paragraph: { text: string; lastY: number; size: number; page: number } | null = null;
  let list: string[] | null = null;
  let nextId = 1;

  const startSection = (heading?: string): PolicySection => {
    const section: PolicySection = { id: `s${nextId++}`, ...(heading ? { heading } : {}), blocks: [] };
    sections.push(section);
    current = section;
    return section;
  };
  const flush = () => {
    const target = current ?? startSection();
    if (paragraph) {
      const text = cleanText(paragraph.text);
      if (text) target.blocks.push({ type: 'paragraph', text });
      paragraph = null;
    }
    if (list) {
      const items = list.map(cleanText).filter(Boolean);
      if (items.length > 0) target.blocks.push({ type: 'list', items });
      list = null;
    }
  };

  for (const line of lines) {
    if (title !== null && line.text === title && line.pageNumber === (pages[0]?.pageNumber ?? 1) && line.size === largest) {
      title = line.text;
      continue;
    }
    if (isMajor(line)) {
      flush();
      // Two big lines in a row are one heading that wrapped.
      const last = sections[sections.length - 1];
      const wrapped = last !== undefined && last.heading !== undefined && last.blocks.length === 0 && line.gap !== null && line.gap < line.size * 1.6;
      if (wrapped && last) last.heading = `${last.heading} ${line.text}`;
      else startSection(line.text);
      continue;
    }
    if (isMinor(line)) {
      flush();
      (current ?? startSection()).blocks.push({ type: 'subheading', text: line.text });
      continue;
    }
    const bullet = BULLET.exec(line.text);
    if (bullet) {
      if (paragraph) flush();
      list = list ?? [];
      list.push(bullet[1] as string);
      continue;
    }
    if (list) {
      // A wrapped bullet continues the last item; a bigger gap ends the list.
      if (line.gap !== null && line.gap <= line.size * 1.7) {
        list[list.length - 1] = joinLines(list[list.length - 1] as string, line.text);
        continue;
      }
      flush();
    }
    const startsNewParagraph =
      paragraph === null ||
      (line.gap === null ? /[.!?:]$/.test(paragraph.text) : line.gap > line.size * 1.7);
    if (paragraph && !startsNewParagraph) {
      paragraph.text = joinLines(paragraph.text, line.text);
      paragraph.lastY = line.y;
      paragraph.page = line.pageNumber;
    } else {
      if (paragraph) flush();
      paragraph = { text: line.text, lastY: line.y, size: line.size, page: line.pageNumber };
    }
  }
  flush();

  const cleaned = sections
    .filter((section) => section.heading !== undefined || section.blocks.length > 0)
    .map((section, index) => ({ ...section, id: `s${index + 1}` }));
  return {
    title: title ? cleanText(title) : null,
    content: { schemaVersion: POLICY_CONTENT_SCHEMA_VERSION, sections: cleaned },
    characterCount,
  };
}

